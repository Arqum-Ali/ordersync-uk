
import { NextRequest, NextResponse } from "next/server";
import crypto from "crypto";

import {
  getAccountsInOrder,
  isAccountMismatch,
  isTokenExpired,
} from "@/lib/aliexpress-account-fallback";

export const runtime = "nodejs";

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();

    const primaryAccountId = String(body.accountId || "").trim();
    const orderId = String(body.orderId || "").trim();

    if (
      !/^\d+$/.test(primaryAccountId) ||
      !/^\d+$/.test(orderId)
    ) {
      return NextResponse.json(
        {
          success: false,
          step: "INPUT_VALIDATION",
          message: "Valid account and order ID are required.",
        },
        { status: 400 }
      );
    }

    const appKey = process.env.ALIEXPRESS_APP_KEY;
    const appSecret = process.env.ALIEXPRESS_APP_SECRET;

    if (!appKey || !appSecret) {
      return NextResponse.json(
        {
          success: false,
          step: "ENVIRONMENT_CONFIGURATION",
          message: "AliExpress environment variables are missing.",
        },
        { status: 500 }
      );
    }

    // Get primary account first, followed by all other accounts.
    const accounts = await getAccountsInOrder(primaryAccountId);

    const attemptedAccounts: string[] = [];
    const expiredAccounts: string[] = [];

    let lastMismatch: any = null;

    for (const account of accounts) {
      const currentAccountId = String(
        account.aliexpress_user_id
      );

      attemptedAccounts.push(currentAccountId);

      // An expired token is not proof of an account mismatch.
      if (isTokenExpired(account)) {
        expiredAccounts.push(currentAccountId);
        continue;
      }

      const method = "aliexpress.trade.ds.order.get";

      const commonParams: Record<string, string> = {
        app_key: appKey,
        v: "2.0",
        timestamp: Date.now().toString(),
        method,
        format: "json",
        session: account.access_token,
        partner_id: "iop-sdk-java-20181207",
        sign_method: "sha256",
        simplify: "true",
      };

      const businessParams: Record<string, string> = {
        single_order_query: JSON.stringify({
          order_id: Number(orderId),
        }),
      };

      const allParams = {
        ...commonParams,
        ...businessParams,
      };

      const signString = Object.keys(allParams)
        .sort()
        .map((key) => key + allParams[key])
        .join("");

      const sign = crypto
        .createHmac("sha256", appSecret)
        .update(signString, "utf8")
        .digest("hex")
        .toUpperCase();

      const queryParams = new URLSearchParams({
        ...commonParams,
        sign,
      });

      const formBody = new URLSearchParams(businessParams);

      let apiResponse: Response;

      try {
        apiResponse = await fetch(
          `https://api-sg.aliexpress.com/sync?${queryParams.toString()}`,
          {
            method: "POST",
            headers: {
              "Content-Type":
                "application/x-www-form-urlencoded;charset=UTF-8",
            },
            body: formBody.toString(),
            cache: "no-store",
          }
        );
      } catch (error) {
        return NextResponse.json(
          {
            success: false,
            step: "ALIEXPRESS_FETCH",
            message: "AliExpress network request failed.",
            accountId: currentAccountId,
            details:
              error instanceof Error
                ? error.message
                : String(error),
          },
          { status: 502 }
        );
      }

      const responseText = await apiResponse.text();

      let result: any;

      try {
        result = JSON.parse(responseText);
      } catch {
        return NextResponse.json(
          {
            success: false,
            step: "ALIEXPRESS_RESPONSE_PARSING",
            message: "AliExpress returned a non-JSON response.",
            accountId: currentAccountId,
            httpStatus: apiResponse.status,
            response: responseText.slice(0, 2000),
          },
          { status: 502 }
        );
      }

      // Only the specific account-mismatch error triggers fallback.
      if (isAccountMismatch(result)) {
        lastMismatch = result.error_response || result;

        console.log(
          `Order ${orderId}: account ${currentAccountId} does not have access. Trying next account.`
        );

        continue;
      }

      // Stop for every other API error.
      if (!apiResponse.ok || result.error_response) {
        return NextResponse.json(
          {
            success: false,
            step: "ALIEXPRESS_API",
            message: "AliExpress could not retrieve this order.",
            httpStatus: apiResponse.status,
            failedAccountId: currentAccountId,
            error: result.error_response || result,
            attemptedAccounts,
          },
          { status: 502 }
        );
      }

      // Order found. Stop searching.
      return NextResponse.json({
        success: true,
        step: "COMPLETED",
        orderId,
        matchedAccountId: currentAccountId,
        matchedAccountLabel: account.account_label,
        primaryAccountId,
        usedFallback: currentAccountId !== primaryAccountId,
        attemptedAccounts,
        data: result,
      });
    }

    // All eligible accounts have been tried.
    return NextResponse.json(
      {
        success: false,
        step: "ORDER_NOT_FOUND_IN_CONNECTED_ACCOUNTS",
        message:
          "Order was not accessible through any connected AliExpress account.",
        orderId,
        primaryAccountId,
        attemptedAccounts,
        expiredAccounts,
        error: lastMismatch,
      },
      {
        status: expiredAccounts.length > 0 ? 401 : 404,
      }
    );

  } catch (error) {
    console.error("AliExpress order details API error:", error);

    return NextResponse.json(
      {
        success: false,
        step: "SERVER_EXCEPTION",
        message: "AliExpress order details API failed.",
        debug:
          error instanceof Error
            ? error.message
            : String(error),
      },
      { status: 500 }
    );
  }
}

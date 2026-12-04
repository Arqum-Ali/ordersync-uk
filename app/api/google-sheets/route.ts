
import { NextRequest, NextResponse } from "next/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// GET: Retrieve all worksheet tabs from your configured spreadsheet
export async function GET(req: NextRequest) {
  try {
    const url = process.env.GOOGLE_APPS_SCRIPT_URL;
    const key = process.env.SKU_INSPECTOR_KEY;

    if (!url || !key) {
      throw new Error("Google Sheets environment variables are missing.");
    }

    const spreadsheetId = process.env.GOOGLE_SPREADSHEET_ID;

    if (!spreadsheetId) {
      throw new Error("Google Spreadsheet ID is missing.");
    }

    const appsScriptUrl = new URL(url);

    appsScriptUrl.searchParams.set("action", "listSheets");
    appsScriptUrl.searchParams.set("key", key);

    const response = await fetch(appsScriptUrl.toString(), {
      method: "GET",
      cache: "no-store",
      redirect: "follow",
    });

    const data = await response.json();

    if (!response.ok || !data.success) {
      throw new Error(data.message || "Unable to retrieve worksheet tabs.");
    }

    return NextResponse.json(data);

  } catch (error) {
    console.error("Google Sheets GET error:", error);

    return NextResponse.json(
      {
        success: false,
        message:
          error instanceof Error
            ? error.message
            : "Google Sheets connection failed.",
      },
      { status: 500 }
    );
  }
}

// POST: Preserve your existing order automation functionality
export async function POST(req: NextRequest) {
  try {
    const url = process.env.ORDER_AUTOMATION_URL;
    const key = process.env.ORDER_AUTOMATION_KEY;

    if (!url || !key) {
      throw new Error("Order automation environment variables are missing.");
    }

    const body = await req.json();

    const allowedActions = [
      "listTabs",
      "getOrders",
      "checkOrder",
      "reserveOrder",
      "saveOrder",
      "recordFailure",
    ];

    if (!allowedActions.includes(body.action)) {
      return NextResponse.json(
        {
          success: false,
          message: "Invalid API action",
        },
        { status: 400 }
      );
    }

    const response = await fetch(url, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        ...body,
        key,
      }),
      cache: "no-store",
      redirect: "follow",
    });

    const text = await response.text();

    let data;

    try {
      data = JSON.parse(text);
    } catch {
      throw new Error("Google Apps Script returned an invalid response.");
    }

    return NextResponse.json(data, {
      status: response.ok && data.success ? 200 : 400,
    });

  } catch (error) {
    console.error("Order automation POST error:", error);

    return NextResponse.json(
      {
        success: false,
        message:
          error instanceof Error
            ? error.message
            : "Google Sheets connection failed.",
      },
      { status: 500 }
    );
  }
}

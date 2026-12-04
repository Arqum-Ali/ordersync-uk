import { NextRequest, NextResponse } from "next/server";

export const runtime = "nodejs";

// GET: list worksheet tabs or read a selected worksheet.
export async function GET(req: NextRequest) {
  try {
    const url = process.env.GOOGLE_APPS_SCRIPT_URL;
    const key = process.env.SKU_INSPECTOR_KEY;

    if (!url || !key) {
      return NextResponse.json(
        { success: false, message: "Google Sheets environment variables are missing." },
        { status: 500 }
      );
    }

    const action = req.nextUrl.searchParams.get("action") || "listSheets";
    const sheetName = req.nextUrl.searchParams.get("sheetName");
    const allowedActions = ["listSheets", "getData"];

    if (!allowedActions.includes(action)) {
      return NextResponse.json({ success: false, message: "Invalid API action." }, { status: 400 });
    }

    if (action === "getData" && !sheetName) {
      return NextResponse.json({ success: false, message: "Worksheet name is required." }, { status: 400 });
    }

    const appsScriptUrl = new URL(url);
    appsScriptUrl.searchParams.set("action", action);
    appsScriptUrl.searchParams.set("key", key);
    if (sheetName) appsScriptUrl.searchParams.set("sheetName", sheetName);

    const response = await fetch(appsScriptUrl.toString(), {
      method: "GET",
      cache: "no-store",
      redirect: "follow",
    });

    const responseText = await response.text();
    let data: any;
    try {
      data = JSON.parse(responseText);
    } catch {
      return NextResponse.json(
        { success: false, message: "Google Apps Script returned invalid JSON.", upstreamStatus: response.status, responsePreview: responseText.substring(0, 500) },
        { status: 502 }
      );
    }

    if (!response.ok || !data.success) {
      return NextResponse.json(
        { success: false, message: "Google Apps Script returned an error.", requestedAction: action, requestedSheet: sheetName, upstreamStatus: response.status, upstreamResponse: data },
        { status: 502 }
      );
    }

    return NextResponse.json(data);
  } catch (error) {
    console.error("Google Sheets GET error:", error);
    return NextResponse.json(
      { success: false, message: error instanceof Error ? error.message : "Google Sheets connection failed." },
      { status: 500 }
    );
  }
}

// POST: save tracking to Google Sheets, or forward existing order automation actions.
export async function POST(req: NextRequest) {
  try {
    const body = await req.json();

    if (body.action === "saveTracking") {
      const url = process.env.GOOGLE_APPS_SCRIPT_URL;
      const key = process.env.SKU_INSPECTOR_KEY;

      if (!url || !key) {
        return NextResponse.json(
          { success: false, message: "Google Sheets environment variables are missing." },
          { status: 500 }
        );
      }

      if (!body.sheetName || !Array.isArray(body.orders) || body.orders.length === 0) {
        return NextResponse.json(
          { success: false, message: "Worksheet name and tracking orders are required." },
          { status: 400 }
        );
      }

      const response = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...body, key }),
        cache: "no-store",
        redirect: "follow",
      });

      const text = await response.text();
      let data: any;
      try {
        data = JSON.parse(text);
      } catch {
        return NextResponse.json(
          { success: false, message: "Google Apps Script returned invalid JSON.", responsePreview: text.substring(0, 500) },
          { status: 502 }
        );
      }

      return NextResponse.json(data, {
        status: response.ok && data.success ? 200 : 400,
      });
    }

    // Preserve the existing order automation endpoint and actions.
    const url = process.env.ORDER_AUTOMATION_URL;
    const key = process.env.ORDER_AUTOMATION_KEY;

    if (!url || !key) {
      throw new Error("Order automation environment variables are missing.");
    }

    const allowedActions = [
      "listTabs",
      "getOrders",
      "checkOrder",
      "reserveOrder",
      "saveOrder",
      "recordFailure",
    ];

    if (!allowedActions.includes(body.action)) {
      return NextResponse.json({ success: false, message: "Invalid API action" }, { status: 400 });
    }

    const response = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ...body, key }),
      cache: "no-store",
      redirect: "follow",
    });

    const text = await response.text();
    let data: any;
    try {
      data = JSON.parse(text);
    } catch {
      throw new Error("Google Apps Script returned an invalid response");
    }

    return NextResponse.json(data, { status: response.ok && data.success ? 200 : 400 });
  } catch (error) {
    console.error("Google Sheets POST error:", error);
    return NextResponse.json(
      { success: false, message: error instanceof Error ? error.message : "Google Sheets connection failed" },
      { status: 500 }
    );
  }
}

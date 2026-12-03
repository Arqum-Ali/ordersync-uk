
const SUPABASE_URL = process.env.SUPABASE_URL!;
const SUPABASE_KEY = process.env.SUPABASE_SECRET_KEY!;

export interface AliExpressAccount {
  account_label: string;
  aliexpress_user_id: string;
  access_token: string;
  access_token_expires_at: string | null;
  connection_status: string;
}

export async function getAccountsInOrder(
  primaryAccountId: string
): Promise<AliExpressAccount[]> {
  if (!SUPABASE_URL || !SUPABASE_KEY) {
    throw new Error("Supabase configuration missing.");
  }

  const url = new URL(
    `${SUPABASE_URL}/rest/v1/aliexpress_accounts`
  );

  url.searchParams.set(
    "select",
    "account_label,aliexpress_user_id,access_token,access_token_expires_at,connection_status"
  );

  url.searchParams.set("connection_status", "eq.connected");

  const response = await fetch(url, {
    method: "GET",
    headers: {
      apikey: SUPABASE_KEY,
      Authorization: `Bearer ${SUPABASE_KEY}`,
    },
    cache: "no-store",
  });

  if (!response.ok) {
    throw new Error(
      `Supabase account lookup failed: ${await response.text()}`
    );
  }

  const accounts: AliExpressAccount[] = await response.json();

  const primary = accounts.find(
    (account) =>
      String(account.aliexpress_user_id) === primaryAccountId
  );

  if (!primary) {
    throw new Error(
      "Selected AliExpress account is not connected."
    );
  }

  // Primary account always comes first.
  return [
    primary,
    ...accounts.filter(
      (account) =>
        String(account.aliexpress_user_id) !== primaryAccountId
    ),
  ];
}

export function isAccountMismatch(result: any): boolean {
  const error =
    result?.error_response ||
    result?.error ||
    result;

  const subCode = String(error?.sub_code || "").toLowerCase();
  const code = String(error?.code || "");
  const type = String(error?.type || "").toUpperCase();
  const message = String(
    error?.sub_msg || error?.msg || ""
  ).toLowerCase();

  return (
    subCode === "isv.insufficient-permission" ||
    (
      code === "15" &&
      type === "ISP" &&
      message.includes("insufficient permission")
    )
  );
}

export function isTokenExpired(account: AliExpressAccount): boolean {
  if (!account.access_token) return true;

  if (!account.access_token_expires_at) return false;

  const expiry = new Date(
    account.access_token_expires_at
  ).getTime();

  return !Number.isFinite(expiry) || Date.now() >= expiry;
}

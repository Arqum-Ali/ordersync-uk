
'use client';

import { useEffect, useState } from 'react';

interface ExtractedOrder {
  orderId: string;
  date?: string;
}

interface ExtractedData {
  accountId: string;
  accountLabel?: string;
  fileName?: string;
  sheetName?: string;
  orders: ExtractedOrder[];
}

interface OrderResult {
  orderId: string;
  loading: boolean;
  success: boolean;
  message?: string;
  trackingMessage?: string;
  data?: any;
  trackingData?: any;

  // Matched AliExpress account
  matchedAccountId?: string;
  matchedAccountLabel?: string;
  usedFallback?: boolean;
}

const DAY_MS = 24 * 60 * 60 * 1000;

function amount(value: any, currency?: string): string {
  if (value === null || value === undefined || value === '') {
    return '';
  }

  return currency ? `${value} ${currency}` : String(value);
}

function getCurrency(value: any, fallback = ''): string {
  return value?.currency_code || fallback;
}

function toTimestamp(value: any): number | null {
  const number = Number(value);

  if (!Number.isFinite(number) || number <= 0) {
    return null;
  }

  return number < 1e12 ? number * 1000 : number;
}

function parseOrderDate(value: any): number | null {
  if (!value) return null;

  const dateString = String(value).trim().replace(/\[[^\]]*\]$/, '');

  const normalized = dateString.includes('T')
    ? dateString
    : dateString.replace(' ', 'T');

  const timestamp = Date.parse(
    /Z$|[+-]\d{2}:\d{2}$/.test(normalized)
      ? normalized
      : `${normalized}Z`
  );

  return Number.isFinite(timestamp) ? timestamp : null;
}

function formatDate(value: any): string {
  const timestamp = toTimestamp(value);

  if (!timestamp) return '';

  return new Date(timestamp).toLocaleDateString('en-GB', {
    timeZone: 'Asia/Karachi',
    day: 'numeric',
    month: 'short',
  });
}

function formatOrderDate(value: any): string {
  const timestamp = parseOrderDate(value);

  if (!timestamp) return String(value || '');

  return formatDate(timestamp);
}

function isDeliveryEvent(event: any): boolean {
  const name = String(event?.tracking_name || '').toLowerCase();

  const description = String(
    event?.tracking_detail_desc || ''
  ).toLowerCase();

  return (
    name.includes('delivered') ||
    description.includes('package delivered') ||
    description.includes('successfully delivered') ||
    description.includes('delivered to recipient')
  );
}

function sleep(ms: number) {
  return new Promise<void>((resolve) => setTimeout(resolve, ms));
}

async function fetchWithRetry(
  url: string,
  options: RequestInit,
  maxRetries = 3
): Promise<Response> {
  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    const response = await fetch(url, options);

    const data = await response.clone().json().catch(() => null);

    const isRateLimited =
      response.status === 429 ||
      data?.error?.code === 'ApiCallLimit';

    if (!isRateLimited || attempt === maxRetries) {
      return response;
    }

    const retryAfter = response.headers.get('Retry-After');

    const retrySeconds =
      retryAfter === null ? 0 : Number(retryAfter);

    const banMatch = String(data?.error?.msg || '')
      .match(/last\s+(\d+)\s+seconds?/i);

    const banMs = banMatch
      ? Number(banMatch[1]) * 1000
      : 0;

    const waitTime = Math.max(
      2000 * Math.pow(2, attempt),
      Number.isFinite(retrySeconds) ? retrySeconds * 1000 : 0,
      banMs
    );

    console.warn(
      `AliExpress rate limit. Retrying in ${waitTime / 1000}s`
    );

    await sleep(waitTime);
  }

  throw new Error('Maximum API retries exceeded.');
}

function getTrackingSummary(orderResult: OrderResult, order: any) {
  const trackingResult =
    orderResult.trackingData?.data?.result;

  const lines = Array.isArray(
    trackingResult?.data?.tracking_detail_line_list
  )
    ? trackingResult.data.tracking_detail_line_list
    : [];

  const events = lines.flatMap((line: any) =>
    (Array.isArray(line.detail_node_list)
      ? line.detail_node_list
      : []
    ).map((event: any) => ({
      ...event,
      timestamp: toTimestamp(event.time_stamp),
    }))
  );

  const sortedEvents = events
    .filter((event: any) => event.timestamp)
    .sort(
      (a: any, b: any) => b.timestamp - a.timestamp
    );

  const latestEvent = sortedEvents[0];

  const trackingNumbers = lines
    .map((line: any) => line.mail_no)
    .filter(Boolean);

  const fallbackLogistics = Array.isArray(
    order.logistics_info_list
  )
    ? order.logistics_info_list
    : [];

  const trackingNumber =
    trackingNumbers.length > 0
      ? [...new Set(trackingNumbers)].join(', ')
      : fallbackLogistics
          .map((item: any) => item.logistics_no)
          .filter(Boolean)
          .join(', ');

  const couriers = lines
    .map((line: any) => String(line.cp_name || '').trim())
    .filter(Boolean);

  const uniqueCouriers = [...new Set(couriers)];

  const deliveryEvents = sortedEvents.filter(
    (event: any) => isDeliveryEvent(event)
  );

  const allPackagesDelivered =
    lines.length > 0 &&
    lines.every((line: any) =>
      Array.isArray(line.detail_node_list) &&
      line.detail_node_list.some((event: any) =>
        isDeliveryEvent(event)
      )
    );

  const deliveryTimestamp = allPackagesDelivered
    ? Math.max(
        ...deliveryEvents.map(
          (event: any) => event.timestamp
        )
      )
    : null;

  const orderTimestamp = parseOrderDate(order.gmt_create);

  let deliveryDays = '';
  let deliveryDaysValue: number | null = null;
  let deliveryPerformance = 'Not Delivered';
  let deliveryDate = '';

  if (!trackingResult?.ret && lines.length === 0) {
    deliveryPerformance = 'Tracking Data Not Found';
  } else if (deliveryTimestamp && orderTimestamp) {
    const difference = deliveryTimestamp - orderTimestamp;

    if (difference >= 0) {
      deliveryDaysValue = difference / DAY_MS;
      deliveryDays = `${deliveryDaysValue.toFixed(1)} days`;

      deliveryPerformance =
        difference > 10 * DAY_MS ? 'Late' : 'On Time';

      deliveryDate = formatDate(deliveryTimestamp);
    } else {
      deliveryPerformance = 'Date Check Required';
      deliveryDate = formatDate(deliveryTimestamp);
    }
  } else if (deliveryTimestamp) {
    deliveryDate = formatDate(deliveryTimestamp);
    deliveryPerformance = 'Order Date Unavailable';
  }

  return {
    courier: uniqueCouriers.join(' / '),
    tracking: trackingNumber,
    latestTrackingEvent: latestEvent?.tracking_name || '',
    description: latestEvent?.tracking_detail_desc || '',
    deliveryDate,
    deliveryDays,
    deliveryDaysValue,
    deliveryPerformance,
  };
}

function getOrderRows(results: OrderResult[]) {
  const rows: any[] = [];

  for (const item of results) {
    const accountName = item.matchedAccountLabel
      ? `${item.matchedAccountLabel} (${item.matchedAccountId || ''})`
      : item.matchedAccountId || 'Not identified';

    if (!item.success || !item.data) {
      rows.push({
        orderId: item.orderId,
        aliExpressAccount: accountName,
        orderStatus: item.loading ? 'Fetching...' : 'Failed',
        apiResult: item.loading
          ? 'Fetching...'
          : item.message || 'Failed',
      });

      continue;
    }

    const order = item.data;
    const store = order.store_info || {};

    const tracking = getTrackingSummary(item, order);

    const products =
      Array.isArray(order.child_order_list) &&
      order.child_order_list.length > 0
        ? order.child_order_list
        : [{}];

    for (const product of products) {
      const currency =
        getCurrency(product.product_price) ||
        getCurrency(order.order_amount) ||
        getCurrency(order.user_order_amount);

      const shippingCurrency =
        getCurrency(product.actual_shipping_fee) || currency;

      rows.push({
        orderId: item.orderId,

        // NEW: Account that successfully retrieved this order.
        aliExpressAccount: accountName,

        created: formatOrderDate(order.gmt_create),
        orderStatus: order.order_status || '',
        paymentDate: formatOrderDate(order.order_paidtime_string),

        courier: tracking.courier,
        tracking: tracking.tracking,
        latestTrackingEvent: tracking.latestTrackingEvent,
        description: tracking.description,
        deliveryDate: tracking.deliveryDate,
        deliveryDays: tracking.deliveryDays,
        deliveryDaysValue: tracking.deliveryDaysValue,
        deliveryPerformance: tracking.deliveryPerformance,

        storeName: store.store_name || '',
        storeId: store.store_id ?? '',

        productName: product.product_name || '',
        productId: product.product_id ?? '',
        skuId: product.sku_id || '',
        quantity: product.product_count ?? '',

        productPrice: amount(
          product.product_price?.amount,
          currency
        ),

        saleFee: amount(
          product.sale_fee?.amount,
          currency
        ),

        actualFee: amount(
          product.actual_fee?.amount,
          currency
        ),

        shippingFeePaid: amount(
          product.actual_shipping_fee?.amount ?? '0.00',
          shippingCurrency
        ),

        orderAmount: amount(
          order.order_amount?.amount,
          getCurrency(order.order_amount)
        ),

        amountPaid: amount(
          order.user_order_amount?.amount,
          getCurrency(order.user_order_amount)
        ),

        endReason: product.end_reason || '',
        storeUrl: store.store_url || '',

        apiResult: item.trackingMessage
          ? `Order Retrieved; ${item.trackingMessage}`
          : 'Order and Tracking Retrieved',
      });
    }
  }

  return rows;
}

const columns = [
  ['Order ID', 'orderId'],
  ['AliExpress Account', 'aliExpressAccount'],
  ['Order Created', 'created'],
  ['Order Status', 'orderStatus'],
  ['Payment Date', 'paymentDate'],

  ['Courier', 'courier'],
  ['Tracking Number', 'tracking'],
  ['Latest Tracking Event', 'latestTrackingEvent'],
  ['Description', 'description'],
  ['Delivery Date', 'deliveryDate'],
  ['Delivery Days', 'deliveryDays'],
  ['Delivery Performance', 'deliveryPerformance'],

  ['Store Name', 'storeName'],
  ['Store ID', 'storeId'],
  ['Product Name', 'productName'],
  ['Product ID', 'productId'],
  ['SKU ID', 'skuId'],
  ['Quantity', 'quantity'],
  ['Product Price', 'productPrice'],
  ['Sale Fee', 'saleFee'],
  ['Actual Fee', 'actualFee'],
  ['Shipping Fee Paid', 'shippingFeePaid'],
  ['Order Amount', 'orderAmount'],
  ['Amount Paid', 'amountPaid'],
  ['End Reason', 'endReason'],
  ['Store URL', 'storeUrl'],
  ['API Result', 'apiResult'],
] as const;

export default function OrderResultsPage() {
  const [extracted, setExtracted] =
    useState<ExtractedData | null>(null);

  const [results, setResults] = useState<OrderResult[]>([]);
  const [pageLoading, setPageLoading] = useState(true);
  const [savingTracking, setSavingTracking] = useState(false);
  const [trackingSaveMessage, setTrackingSaveMessage] = useState('');

  const [orderFilter, setOrderFilter] =
    useState<'all' | 'late' | 'over7'>('all');

  useEffect(() => {
    let cancelled = false;

    async function loadOrders() {
      try {
        const saved = sessionStorage.getItem(
          'aliexpress-extracted-orders'
        );

        if (!saved) {
          setPageLoading(false);
          return;
        }

        const parsed: ExtractedData = JSON.parse(saved);

        if (
          !parsed.accountId ||
          !Array.isArray(parsed.orders)
        ) {
          throw new Error(
            'Invalid extracted order data. Upload your Excel file again.'
          );
        }

        const uniqueOrders = Array.from(
          new Map(
            parsed.orders
              .map((order) => ({
                orderId: String(order.orderId || '').trim(),
              }))
              .filter((order) => /^\d+$/.test(order.orderId))
              .map((order) => [order.orderId, order])
          ).values()
        );

        if (cancelled) return;

        setExtracted(parsed);

        setResults(
          uniqueOrders.map((order) => ({
            orderId: order.orderId,
            loading: true,
            success: false,
          }))
        );

        setPageLoading(false);

        // Each order starts with the originally selected account.
        for (const order of uniqueOrders) {
          if (cancelled) return;

          try {
            // STEP 1: Retrieve order details.
            const orderResponse = await fetchWithRetry(
              '/api/aliexpress/order-details',
              {
                method: 'POST',
                headers: {
                  'Content-Type': 'application/json',
                },
                body: JSON.stringify({
                  accountId: parsed.accountId,
                  orderId: order.orderId,
                }),
              }
            );

            const orderApi = await orderResponse.json();

            if (!orderResponse.ok || orderApi.success !== true) {
              throw new Error(
                orderApi.message ||
                `Order API failed (${orderResponse.status})`
              );
            }

            const orderData = orderApi.data?.result;

            if (!orderData) {
              throw new Error(
                'AliExpress returned no order details.'
              );
            }

            // The account that actually found the order.
            const matchedAccountId =
              orderApi.matchedAccountId || parsed.accountId;

            const matchedAccountLabel =
              orderApi.matchedAccountLabel ||
              (matchedAccountId === parsed.accountId
                ? parsed.accountLabel
                : matchedAccountId);

            if (cancelled) return;

            let trackingData: any = undefined;
            let trackingMessage = '';

            // STEP 2: Retrieve tracking using the matched account.
            try {
              const trackingResponse = await fetchWithRetry(
                '/api/aliexpress/order-tracking',
                {
                  method: 'POST',
                  headers: {
                    'Content-Type': 'application/json',
                  },
                  body: JSON.stringify({
                    accountId: matchedAccountId,
                    orderId: order.orderId,
                    language: 'en_US',
                  }),
                }
              );

              const trackingApi = await trackingResponse.json();

              if (
                !trackingResponse.ok ||
                trackingApi.success !== true
              ) {
                trackingMessage =
                  trackingApi.message ||
                  `Tracking API failed (${trackingResponse.status})`;
              } else {
                trackingData = trackingApi;

                if (trackingApi.data?.result?.ret !== true) {
                  trackingMessage =
                    trackingApi.data?.result?.msg ||
                    'Tracking Data Not Found';
                }
              }
            } catch (trackingError) {
              trackingMessage =
                trackingError instanceof Error
                  ? trackingError.message
                  : 'Tracking request failed.';
            }

            if (cancelled) return;

            // STEP 3: Save order and matched account information.
            setResults((previous) =>
              previous.map((item) =>
                item.orderId === order.orderId
                  ? {
                      ...item,
                      loading: false,
                      success: true,
                      data: orderData,
                      trackingData,
                      trackingMessage,

                      matchedAccountId,
                      matchedAccountLabel,
                      usedFallback:
                        orderApi.usedFallback === true,
                    }
                  : item
              )
            );
          } catch (error) {
            if (cancelled) return;

            setResults((previous) =>
              previous.map((item) =>
                item.orderId === order.orderId
                  ? {
                      ...item,
                      loading: false,
                      success: false,
                      message:
                        error instanceof Error
                          ? error.message
                          : 'Request failed.',
                    }
                  : item
              )
            );
          }
        }
      } catch (error) {
        console.error(
          'Could not load AliExpress orders:',
          error
        );

        setPageLoading(false);
      }
    }

    loadOrders();

    return () => {
      cancelled = true;
    };
  }, []);

  const allSpreadsheetRows = getOrderRows(results);

  const lateRows = allSpreadsheetRows.filter(
    (row) => row.deliveryPerformance === 'Late'
  );

  const over7Rows = allSpreadsheetRows.filter(
    (row) =>
      typeof row.deliveryDaysValue === 'number' &&
      row.deliveryDaysValue > 7
  );

  const totalOrders = new Set(
    allSpreadsheetRows.map((row) => row.orderId)
  ).size;

  const lateOrders = new Set(
    lateRows.map((row) => row.orderId)
  ).size;

  const over7Orders = new Set(
    over7Rows.map((row) => row.orderId)
  ).size;

  const spreadsheetRows =
    orderFilter === 'late'
      ? lateRows
      : orderFilter === 'over7'
        ? over7Rows
        : allSpreadsheetRows;

  async function saveTrackingToGoogleSheets() {
    if (!extracted?.sheetName) {
      setTrackingSaveMessage(
        'Selected worksheet name is missing. Go back to Order Management, select a worksheet, and extract the orders again.'
      );
      return;
    }

    const trackingMap = new Map<string, string>();

    // Use all retrieved results, regardless of the active table filter.
    for (const row of allSpreadsheetRows) {
      const orderId = String(row.orderId || '').trim();
      const tracking = String(row.tracking || '').trim();

      if (/^\d+$/.test(orderId) && tracking && !trackingMap.has(orderId)) {
        trackingMap.set(orderId, tracking);
      }
    }

    const orders = Array.from(trackingMap.entries()).map(
      ([orderId, tracking]) => ({ orderId, tracking })
    );

    if (orders.length === 0) {
      setTrackingSaveMessage('No tracking numbers are available to save yet.');
      return;
    }

    try {
      setSavingTracking(true);
      setTrackingSaveMessage('');

      const response = await fetch('/api/google-sheets', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'saveTracking',
          sheetName: extracted.sheetName,
          orders,
        }),
      });

      const data = await response.json();

      if (!response.ok || data.success !== true) {
        throw new Error(data.message || 'Could not save tracking numbers.');
      }

      setTrackingSaveMessage(
        `Saved to ${data.sheetName || extracted.sheetName}: ${data.updated || 0} rows updated; ${data.alreadyFilled || 0} rows already had tracking numbers.`
      );
    } catch (error) {
      setTrackingSaveMessage(
        error instanceof Error ? error.message : 'Failed to save tracking numbers.'
      );
    } finally {
      setSavingTracking(false);
    }
  }

  if (pageLoading) {
    return (
      <main style={styles.page}>
        Loading AliExpress orders...
      </main>
    );
  }

  if (!extracted) {
    return (
      <main style={styles.page}>
        <section style={styles.panel}>
          <h2>No extracted orders found</h2>

          <p>
            Please upload your Excel file and extract Order IDs first.
          </p>

          <a href="/aliexpress/orders">
            Back to Order Management
          </a>
        </section>
      </main>
    );
  }

  return (
    <main style={styles.page}>
      <div style={styles.container}>
        <header style={styles.header}>
          <div>
            <p style={styles.eyebrow}>
              ALIEXPRESS ORDER MANAGEMENT
            </p>

            <h1 style={styles.heading}>
              Order Results
            </h1>

            <p style={styles.subtitle}>
              Order and tracking information retrieved directly
              from AliExpress.
            </p>
          </div>

          <a
            href="/aliexpress/orders"
            style={styles.backButton}
          >
            Back to Upload
          </a>
        </header>

        <section style={styles.panel}>
          <div style={styles.resultsHeader}>
            <div>
              <h2 style={styles.sectionTitle}>
                AliExpress Order Spreadsheet
              </h2>

              <p style={styles.subtitle}>
                Each product appears on its own row.
                Order and tracking information comes from AliExpress.
              </p>

              <p style={styles.selectedAccount}>
                Primary account: {extracted.accountLabel || extracted.accountId}
              </p>
            </div>
          </div>

          <div style={{ marginBottom: '18px' }}>
            <button
              type="button"
              onClick={saveTrackingToGoogleSheets}
              disabled={savingTracking || results.some((item) => item.loading)}
              style={{
                background:
                  savingTracking || results.some((item) => item.loading)
                    ? '#94a3b8'
                    : '#15803d',
                color: '#ffffff',
                border: 'none',
                borderRadius: '8px',
                padding: '12px 20px',
                fontSize: '14px',
                fontWeight: 700,
                cursor:
                  savingTracking || results.some((item) => item.loading)
                    ? 'not-allowed'
                    : 'pointer',
              }}
            >
              {savingTracking
                ? 'Saving Tracking Numbers...'
                : results.some((item) => item.loading)
                  ? 'Waiting for order lookups to finish...'
                  : 'Save Tracking Numbers to Google Sheets'}
            </button>

            {trackingSaveMessage && (
              <p role="status" style={{ marginTop: '10px', fontSize: '13px' }}>
                {trackingSaveMessage}
              </p>
            )}
            <p style={{ color: '#64748b', fontSize: '12px', marginTop: '7px' }}>
              Saves each retrieved tracking number against its matching AliExpress order ID. Existing Tracking cells are left unchanged.
            </p>
          </div>

          <div style={styles.filters}>
            {([
              ['all', `All Orders (${totalOrders})`, '#2563eb'],
              ['late', `Late Orders (${lateOrders})`, '#dc2626'],
              ['over7', `More Than 7 Days (${over7Orders})`, '#d97706'],
            ] as const).map(([filter, label, color]) => (
              <button
                key={filter}
                type="button"
                aria-pressed={orderFilter === filter}
                onClick={() => setOrderFilter(filter)}
                style={{
                  ...styles.filterButton,
                  background:
                    orderFilter === filter ? color : '#ffffff',
                  color:
                    orderFilter === filter ? '#ffffff' : color,
                }}
              >
                {label}
              </button>
            ))}
          </div>

          {spreadsheetRows.length === 0 ? (
            <p>
              {orderFilter === 'all'
                ? 'No order results are available.'
                : 'No orders match this filter.'}
            </p>
          ) : (
            <div style={styles.tableWrapper}>
              <table style={styles.table}>
                <thead>
                  <tr>
                    <th style={styles.th}>#</th>

                    {columns.map(([label]) => (
                      <th key={label} style={styles.th}>
                        {label}
                      </th>
                    ))}
                  </tr>
                </thead>

                <tbody>
                  {spreadsheetRows.map((row, index) => (
                    <tr key={`${row.orderId}-${index}`}>
                      <td style={styles.rowNumber}>
                        {index + 1}
                      </td>

                      {columns.map(([label, key]) => (
                        <td
                          key={label}
                          style={{
                            ...styles.td,
                            ...(key === 'aliExpressAccount'
                              ? styles.accountCell
                              : {}),
                          }}
                          title={String(row[key] ?? '')}
                        >
                          {key === 'storeUrl' && row[key] ? (
                            <a
                              href={row[key]}
                              target="_blank"
                              rel="noreferrer"
                            >
                              Open Store
                            </a>
                          ) : key === 'deliveryPerformance' ? (
                            <span
                              style={{
                                fontWeight: 700,
                                color:
                                  row[key] === 'On Time'
                                    ? '#15803d'
                                    : row[key] === 'Late'
                                      ? '#dc2626'
                                      : '#64748b',
                              }}
                            >
                              {String(row[key] ?? '')}
                            </span>
                          ) : key === 'aliExpressAccount' ? (
                            <span style={styles.accountBadge}>
                              {String(row[key] ?? '')}
                            </span>
                          ) : (
                            String(row[key] ?? '')
                          )}
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          <p style={styles.note}>
            Excel supplies only the AliExpress Order IDs.
            Order, product, store, payment and tracking information
            is retrieved from AliExpress. The AliExpress Account
            column shows the account that successfully retrieved
            each order. Delivery is Late only when the confirmed
            delivery timestamp is more than 10 full days after
            the order creation timestamp. Tracking information
            unavailable from AliExpress does not cause the order
            details to be discarded. Tax and discount columns
            are excluded. Shipping Fee Paid uses only
            actual_shipping_fee.amount.
          </p>
        </section>
      </div>
    </main>
  );
}

const styles: Record<string, React.CSSProperties> = {
  page: {
    minHeight: '100vh',
    background: '#f5f7fb',
    padding: '35px 20px',
    color: '#172033',
  },

  container: {
    maxWidth: '1600px',
    margin: '0 auto',
  },

  header: {
    display: 'flex',
    justifyContent: 'space-between',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: '20px',
    marginBottom: '25px',
  },

  eyebrow: {
    color: '#64748b',
    fontSize: '12px',
    fontWeight: 700,
    letterSpacing: '1px',
  },

  heading: {
    fontSize: '30px',
    margin: '8px 0',
  },

  subtitle: {
    color: '#64748b',
    fontSize: '14px',
  },

  selectedAccount: {
    color: '#334155',
    fontSize: '13px',
    fontWeight: 600,
    marginTop: '10px',
  },

  backButton: {
    background: '#fff',
    border: '1px solid #dce2eb',
    padding: '11px 17px',
    borderRadius: '8px',
    textDecoration: 'none',
    color: '#172033',
    fontWeight: 600,
  },

  panel: {
    background: '#fff',
    border: '1px solid #e5eaf1',
    borderRadius: '12px',
    padding: '24px',
    marginBottom: '22px',
  },

  sectionTitle: {
    fontSize: '19px',
    margin: '0 0 18px',
  },

  resultsHeader: {
    display: 'flex',
    justifyContent: 'space-between',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: '12px',
    marginBottom: '18px',
  },

  filters: {
    display: 'flex',
    gap: '10px',
    flexWrap: 'wrap',
    marginBottom: '20px',
  },

  filterButton: {
    padding: '10px 16px',
    border: '1px solid #dce2eb',
    borderRadius: '8px',
    fontSize: '13px',
    fontWeight: 700,
    cursor: 'pointer',
    transition: 'all 0.2s ease',
  },

  tableWrapper: {
    width: '100%',
    overflowX: 'auto',
    border: '1px solid #dce2eb',
    borderRadius: '8px',
  },

  table: {
    width: '100%',
    minWidth: '2400px',
    borderCollapse: 'collapse',
    fontSize: '13px',
    whiteSpace: 'nowrap',
  },

  th: {
    background: '#eaf0f7',
    color: '#334155',
    textAlign: 'left',
    padding: '12px 14px',
    borderBottom: '1px solid #dce2eb',
    fontWeight: 700,
    position: 'sticky',
    top: 0,
    zIndex: 1,
  },

  rowNumber: {
    background: '#f8fafc',
    padding: '11px 12px',
    borderBottom: '1px solid #edf0f5',
    textAlign: 'center',
    color: '#64748b',
  },

  td: {
    padding: '11px 14px',
    borderBottom: '1px solid #edf0f5',
    color: '#334155',
    maxWidth: '300px',
    overflow: 'hidden',
    textOverflow: 'ellipsis',
  },

  accountCell: {
    minWidth: '190px',
    maxWidth: '260px',
  },

  accountBadge: {
    display: 'inline-block',
    background: '#eff6ff',
    color: '#1d4ed8',
    border: '1px solid #bfdbfe',
    borderRadius: '6px',
    padding: '5px 9px',
    fontWeight: 600,
    fontSize: '12px',
  },

  note: {
    color: '#64748b',
    fontSize: '12px',
    marginTop: '15px',
    lineHeight: 1.7,
  },
};

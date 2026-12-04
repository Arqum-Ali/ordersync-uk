
'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import styles from './orders.module.css';

type AliExpressAccount = {
  account_label: string;
  aliexpress_user_id: string;
  connection_status: string;
  access_token_expires_at: string;
};

type GoogleSheet = {
  name: string;
  sheetId: number;
};

type ExtractedOrder = {
  orderId: string;
  date: string;
};

function normalizeHeader(value: unknown): string {
  return String(value ?? '')
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '');
}

function splitAliExpressOrderIds(value: string): string[] {
  const trimmedValue = value.trim();

  if (!trimmedValue) return [];

  const orderIds = trimmedValue
    .split(/\s*-+\s*/)
    .map((id) => id.trim());

  if (orderIds.some((id) => !id)) {
    throw new Error('Empty Order ID found between separators.');
  }

  return orderIds;
}

function parseSheetDate(
  value: unknown,
  fallbackYear: number
): string | null {
  const text = String(value ?? '').trim();

  if (!text) return null;

  // Format: 2026-12-01 or 2026/12/01
  let match = text.match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})$/);

  if (match) {
    return `${match[1]}-${match[2].padStart(2, '0')}-${match[3].padStart(2, '0')}`;
  }

  // Format: 01/12/2026 or 01-12-2026
  match = text.match(/^(\d{1,2})[-/](\d{1,2})[-/](\d{4})$/);

  if (match) {
    return `${match[3]}-${match[2].padStart(2, '0')}-${match[1].padStart(2, '0')}`;
  }

  const monthNames = [
    'jan', 'feb', 'mar', 'apr', 'may', 'jun',
    'jul', 'aug', 'sep', 'oct', 'nov', 'dec',
  ];

  // Format: 1 Dec 2026
  match = text.match(/^(\d{1,2})[-/\s]+([A-Za-z]{3,})[-/\s]+(\d{2,4})$/);

  if (match) {
    const month = monthNames.indexOf(match[2].slice(0, 3).toLowerCase());
    let year = Number(match[3]);

    if (year < 100) {
      year += year >= 70 ? 1900 : 2000;
    }

    if (month !== -1) {
      return `${year}-${String(month + 1).padStart(2, '0')}-${String(Number(match[1])).padStart(2, '0')}`;
    }
  }

  // Format: 1 Dec (year taken from selected start date)
  match = text.match(/^(\d{1,2})[-/\s]+([A-Za-z]{3,})$/);

  if (match) {
    const month = monthNames.indexOf(match[2].slice(0, 3).toLowerCase());

    if (month !== -1) {
      return `${fallbackYear}-${String(month + 1).padStart(2, '0')}-${String(Number(match[1])).padStart(2, '0')}`;
    }
  }

  return null;
}

export default function AliExpressOrdersPage() {
  const [accounts, setAccounts] = useState<AliExpressAccount[]>([]);
  const [selectedAccount, setSelectedAccount] = useState('');

  const [sheets, setSheets] = useState<GoogleSheet[]>([]);
  const [selectedSheet, setSelectedSheet] = useState('');

  const [loading, setLoading] = useState(true);
  const [loadingSheets, setLoadingSheets] = useState(true);
  const [error, setError] = useState('');

  const [startDate, setStartDate] = useState('');
  const [endDate, setEndDate] = useState('');
  const [processing, setProcessing] = useState(false);

  // Load AliExpress accounts.
  useEffect(() => {
    async function loadAccounts() {
      try {
        const response = await fetch('/api/aliexpress/accounts', {
          cache: 'no-store',
        });

        const data = await response.json();

        if (!response.ok || !data.success) {
          throw new Error(data.message || 'Could not load accounts.');
        }

        setAccounts(data.accounts || []);

        if (data.accounts?.length > 0) {
          setSelectedAccount(data.accounts[0].aliexpress_user_id);
        }
      } catch (err) {
        setError(
          err instanceof Error ? err.message : 'Could not load accounts.'
        );
      } finally {
        setLoading(false);
      }
    }

    loadAccounts();
  }, []);

  // Load worksheet tabs from Google Sheets.
  async function loadSheets() {
    setLoadingSheets(true);
    setError('');

    try {
      const response = await fetch(
        '/api/google-sheets?action=listSheets',
        { cache: 'no-store' }
      );

      const data = await response.json();

      if (!response.ok || !data.success) {
        throw new Error(data.message || 'Could not load Google worksheets.');
      }

      const availableSheets: GoogleSheet[] = data.sheets || [];

      setSheets(availableSheets);

      // Select Betelbee Nov by default if it exists.
      const defaultSheet = availableSheets.find(
        (sheet) => sheet.name === 'Betelbee Nov'
      );

      if (defaultSheet) {
        setSelectedSheet(defaultSheet.name);
      } else if (availableSheets.length > 0) {
        setSelectedSheet(availableSheets[0].name);
      } else {
        setSelectedSheet('');
      }
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : 'Could not load Google worksheets.'
      );
    } finally {
      setLoadingSheets(false);
    }
  }

  useEffect(() => {
    loadSheets();
  }, []);

  // Read the selected Google worksheet and extract orders.
  async function extractOrders() {
    if (!selectedSheet || !startDate || !endDate || !selectedAccount) {
      return;
    }

    if (startDate > endDate) {
      setError('The start date cannot be after the end date.');
      return;
    }

    setProcessing(true);
    setError('');

    try {
      const response = await fetch(
        `/api/google-sheets?action=getData&sheetName=${encodeURIComponent(selectedSheet)}`,
        { cache: 'no-store' }
      );

      const data = await response.json();

      if (!response.ok || !data.success) {
        throw new Error(data.message || 'Could not read the selected worksheet.');
      }

      const originalHeaders: string[] = (data.headers || []).map(
        (header: unknown) => String(header ?? '').trim()
      );

      const rows: string[][] = data.rows || [];

      if (!originalHeaders.length || !rows.length) {
        throw new Error('The selected worksheet has no order data.');
      }

      const headers = originalHeaders.map(normalizeHeader);

      const dateIndex = headers.indexOf('date');
      const orderIdIndex = headers.indexOf('aliexpressorderid');

      if (dateIndex === -1) {
        throw new Error('Could not find the "Date" column.');
      }

      if (orderIdIndex === -1) {
        throw new Error('Could not find the "Ali Express order ID" column.');
      }

      // Preserve the original spreadsheet columns.
      const columns = [...originalHeaders];

      let trackingIndex = headers.indexOf('tracking');

      if (trackingIndex === -1) {
        trackingIndex = columns.length;
        columns.push('Tracking');
      }

      let statusIndex = headers.indexOf('status');

      if (statusIndex === -1) {
        statusIndex = columns.length;
        columns.push('Status');
      }

      const matchingRows: {
        excelRowNumber: number;
        cells: unknown[];
        orderId: string;
        date: string;
      }[] = [];

      const uniqueOrders = new Map<string, ExtractedOrder>();

      let matchingDateRows = 0;
      let skippedRows = 0;

      const fallbackYear = Number(startDate.substring(0, 4));

      for (let index = 0; index < rows.length; index++) {
        try {
          const originalRow = rows[index] || [];

          const orderDate = parseSheetDate(
            originalRow[dateIndex],
            fallbackYear
          );

          // Ignore rows outside the selected date range.
          if (
            !orderDate ||
            orderDate < startDate ||
            orderDate > endDate
          ) {
            continue;
          }

          matchingDateRows++;

          const rawOrderId = String(
            originalRow[orderIdIndex] ?? ''
          ).trim();

          if (!rawOrderId) {
            skippedRows++;
            continue;
          }

          let orderIds: string[];

          try {
            orderIds = splitAliExpressOrderIds(rawOrderId);
          } catch {
            skippedRows++;
            continue;
          }

          // Only accept numeric AliExpress order IDs.
          if (
            orderIds.length === 0 ||
            orderIds.some((id) => !/^\d+$/.test(id))
          ) {
            skippedRows++;
            continue;
          }

          for (const orderId of orderIds) {
            const cells = [...originalRow];

            cells[orderIdIndex] = orderId;

            while (cells.length < columns.length) {
              cells.push('');
            }

            matchingRows.push({
              excelRowNumber: index + 2,
              cells,
              orderId,
              date: orderDate,
            });

            // Each unique order ID is only requested once.
            if (!uniqueOrders.has(orderId)) {
              uniqueOrders.set(orderId, {
                orderId,
                date: orderDate,
              });
            }
          }
        } catch (rowError) {
          skippedRows++;

          console.warn(
            `Skipping Google Sheet row ${index + 2}:`,
            rowError
          );
        }
      }

      const extractedOrders = Array.from(uniqueOrders.values());

      if (matchingRows.length === 0) {
        throw new Error(
          `No valid AliExpress Order IDs were found in the selected date range. ${skippedRows} rows were skipped.`
        );
      }

      const savedResults = {
        accountId: selectedAccount,

        accountLabel:
          accounts.find(
            (account) => account.aliexpress_user_id === selectedAccount
          )?.account_label || selectedAccount,

        fileName: `Google Sheets - ${selectedSheet}`,
        sheetName: selectedSheet,

        startDate,
        endDate,

        matchingDateRows,
        rowsWithOrderIds: matchingRows.length,
        uniqueOrderCount: extractedOrders.length,
        skippedRows,

        columns,
        trackingIndex,
        statusIndex,

        rows: matchingRows,
        orders: extractedOrders,
      };

      sessionStorage.setItem(
        'aliexpress-extracted-orders',
        JSON.stringify(savedResults)
      );

      console.log('AliExpress extraction completed:', {
        sheetName: selectedSheet,
        dateRows: matchingDateRows,
        extractedRows: matchingRows.length,
        uniqueOrders: extractedOrders.length,
        skippedRows,
      });

      window.location.href = '/aliexpress/orders/results';
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : 'Could not read the Google worksheet.'
      );
    } finally {
      setProcessing(false);
    }
  }

  const canContinue =
    selectedAccount &&
    selectedSheet &&
    startDate &&
    endDate &&
    startDate <= endDate;

  return (
    <main className={styles.page}>
      <section className={styles.panel}>
        <div className={styles.eyebrow}>
          ALIEXPRESS INTEGRATION
        </div>

        <h1>Order Management</h1>

        <p className={styles.intro}>
          Select your account, choose a Google worksheet and date range.
        </p>

        {/* Account selection */}
        <div className={styles.section}>
          <strong className={styles.sectionTitle}>
            1. Select AliExpress Account
          </strong>

          {loading && <p>Loading accounts...</p>}

          {!loading && !error && accounts.length === 0 && (
            <p>No connected accounts. Please authorize an account first.</p>
          )}

          {accounts.map((account) => (
            <label
              key={account.aliexpress_user_id}
              className={`${styles.accountOption} ${
                selectedAccount === account.aliexpress_user_id
                  ? styles.accountSelected
                  : ''
              }`}
            >
              <input
                type="radio"
                name="aliexpressAccount"
                value={account.aliexpress_user_id}
                checked={selectedAccount === account.aliexpress_user_id}
                onChange={() =>
                  setSelectedAccount(account.aliexpress_user_id)
                }
                style={{ marginRight: '10px' }}
              />

              <strong>{account.account_label}</strong>

              <p className={styles.accountDetails}>
                Status: {account.connection_status}
              </p>
            </label>
          ))}
        </div>

        {/* Google worksheet selection */}
        <div className={styles.section}>
          <strong className={styles.sectionTitle}>
            2. Select Google Worksheet
          </strong>

          {loadingSheets ? (
            <p>Loading Google worksheets...</p>
          ) : (
            <>
              <select
                className={styles.dateInput}
                value={selectedSheet}
                onChange={(event) => setSelectedSheet(event.target.value)}
                disabled={sheets.length === 0}
              >
                {sheets.length === 0 && (
                  <option value="">No worksheets found</option>
                )}

                {sheets.map((sheet) => (
                  <option key={sheet.sheetId} value={sheet.name}>
                    {sheet.name}
                  </option>
                ))}
              </select>

              <button
                type="button"
                onClick={loadSheets}
                disabled={loadingSheets}
                style={{ marginTop: '10px' }}
              >
                Refresh worksheets
              </button>
            </>
          )}

          <p className={styles.mutedText}>
            Select the worksheet containing your customer orders.
          </p>
        </div>

        {/* Date selection */}
        <div className={styles.section}>
          <strong className={styles.sectionTitle}>
            3. Select Date Range
          </strong>

          <div className={styles.dateGrid}>
            <div>
              <label className={styles.fieldLabel}>
                Start Date
              </label>

              <input
                className={styles.dateInput}
                type="date"
                value={startDate}
                onChange={(event) => setStartDate(event.target.value)}
              />
            </div>

            <div>
              <label className={styles.fieldLabel}>
                End Date
              </label>

              <input
                className={styles.dateInput}
                type="date"
                min={startDate || undefined}
                value={endDate}
                onChange={(event) => setEndDate(event.target.value)}
              />
            </div>
          </div>

          <p className={styles.mutedText}>
            Only orders within this date range will be extracted.
          </p>
        </div>

        {error && (
          <p style={{ color: 'red' }}>
            {error}
          </p>
        )}

        <button
          type="button"
          className={styles.primaryButton}
          disabled={!canContinue || processing || loadingSheets || loading}
          onClick={extractOrders}
          style={{
            opacity:
              canContinue && !processing && !loadingSheets && !loading
                ? 1
                : 0.5,
            cursor:
              canContinue && !processing && !loadingSheets && !loading
                ? 'pointer'
                : 'not-allowed',
          }}
        >
          {processing ? 'Reading Google Sheet...' : 'Extract Order IDs'}
        </button>

        <p className={styles.mutedText}>
          Your original spreadsheet columns will be preserved.
          Multiple Order IDs separated by - or -- are processed separately.
          Invalid or unreadable rows are skipped automatically.
          Each unique AliExpress Order ID is retrieved only once.
        </p>

        <p>
          <Link href="/aliexpress/orders/results">
            View Previous Results
          </Link>
        </p>
      </section>
    </main>
  );
}

import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import { computeLedgerAccounting, roundCurrency, roundWeightKg } from '../src/utils/ledgerAccounting.ts';
import { normalizeKiranaState, validateBackupData, createEmptyStoreState } from '../src/data/defaultData.ts';
import { saveAttachmentNonOverwriting, saveRestoredAttachmentsBatch, getAllAttachments, clearAllAttachmentsStorage } from '../src/utils/attachmentStorage.ts';

//tiny 1x1 JPEG base64 sample for fast attachment sync/binary tests
const SAMPLE_JPEG_BASE64 =
  '/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAP//////////////////////////////////////////////////////////////////////////////////////wgALCAABAAEBAREA/8QAFBABAAAAAAAAAAAAAAAAAAAAAP/aAAgBAQABPxA=';
const SAMPLE_JPEG_DATA_URL = `data:image/jpeg;base64,${SAMPLE_JPEG_BASE64}`;

async function runTests(): Promise<void> {
  const tempDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'khatapos-test-'));
  process.env.NODE_ENV = 'production';
  process.env.KHATAPOS_DATA_DIR = tempDataDir;
  process.env.KHATAPOS_NO_LISTEN = '1';
  delete process.env.KHATAPOS_TEST_MODE;
  delete process.env.KHATAPOS_ALLOW_OTP_PREVIEW;

  const { createServerApp } = await import('../server.ts');
  const app = await createServerApp();
  const server = app.listen(0, '127.0.0.1');

  await new Promise<void>((resolve) => {
    server.once('listening', () => resolve());
  });

  const { port } = server.address() as AddressInfo;
  const baseUrl = `http://127.0.0.1:${port}`;

  let passed = 0;
  const test = async (name: string, fn: () => Promise<void> | void) => {
    try {
      await fn();
      passed += 1;
      console.log(`PASS: ${name}`);
    } catch (err) {
      console.error(`FAIL: ${name}`);
      throw err;
    }
  };

  try {
    // 1. Accounting & Precision
    await test('Ledger accounting handles bills, partial payments, advances, and loose weight precision', () => {
      assert.equal(roundWeightKg(0.1 + 0.2), 0.3);
      assert.equal(roundCurrency(149.6), 150);

      const ledger = [
        { id: 'e3', type: 'payment' as const, date: '2026-01-03T10:00:00Z', amount: 1500 },
        { id: 'e2', type: 'payment' as const, date: '2026-01-02T10:00:00Z', amount: 400 },
        { id: 'e1', type: 'bill' as const, date: '2026-01-01T10:00:00Z', amount: 1200 },
      ];
      const acc = computeLedgerAccounting(ledger);
      assert.equal(acc.totalSupplied, 1200);
      assert.equal(acc.totalPayments, 1900);
      assert.equal(acc.netBalance, -700);
      assert.equal(acc.status, 'CREDIT');

      const dueAcc = computeLedgerAccounting([
        { id: 'b1', type: 'bill', date: '2026-01-01T10:00:00Z', amount: 1000 },
        { id: 'p1', type: 'payment', date: '2026-01-01T10:01:00Z', amount: 300 },
      ]);
      assert.equal(dueAcc.netBalance, 700);
      assert.equal(dueAcc.status, 'DEBIT');

      const settledAcc = computeLedgerAccounting([
        { id: 'b1', type: 'bill', date: '2026-01-01T10:00:00Z', amount: 500 },
        { id: 'p1', type: 'payment', date: '2026-01-01T10:01:00Z', amount: 500 },
      ]);
      assert.equal(settledAcc.netBalance, 0);
      assert.equal(settledAcc.status, 'ZERO');
    });

    await test('normalizeKiranaState & validateBackupData keep data consistent and reject malformed backup', () => {
      const bad = validateBackupData({ products: 'invalid' });
      assert.equal(bad.ok, false);

      const empty = createEmptyStoreState();
      const valid = validateBackupData({
        ...empty,
        products: [{ id: 'p1', name: 'Atta', type: 'loose', price: 140, costPrice: 120, stock: 50, lowLimit: 5 }],
        customers: [],
        bills: [],
      });
      assert.equal(valid.ok, true);

      const norm = normalizeKiranaState(empty);
      assert.equal(norm.products.length, 0);
      assert.deepEqual(norm.deletedProductIds, []);
    });

    await test('Local attachment storage enforces non-overwriting transaction uniqueness', async () => {
      await clearAllAttachmentsStorage();
      const attA = {
        id: 'att_local_1',
        customerId: 'c_1',
        transactionId: 'tx_1',
        type: 'MANUAL_UDHAR_BILL' as const,
        mimeType: 'image/jpeg',
        dataUrl: SAMPLE_JPEG_DATA_URL,
        width: 1,
        height: 1,
        createdAt: new Date().toISOString(),
        syncStatus: 'pending' as const,
      };
      const first = await saveAttachmentNonOverwriting(attA);
      assert.equal(first.saved, true);

      // Same transactionId & customerId with a different attachment ID must not overwrite
      const duplicate = await saveAttachmentNonOverwriting({
        ...attA,
        id: 'att_local_2',
      });
      assert.equal(duplicate.saved, false);
      assert.equal(duplicate.attachment.id, 'att_local_1');

      const restored = await saveRestoredAttachmentsBatch([attA]);
      assert.equal(Object.keys(restored).length, 1);
      assert.equal((await getAllAttachments()).length, 1);
      await clearAllAttachmentsStorage();
    });

    // 2. Cloud Sync, Idempotency & Non-Destructive Guard
    let storeId = '';
    let device1Secret = '';

    await test('Initial cloud sync creates store, returns credentials, and issues permanent share tokens', async () => {
      const res = await fetch(`${baseUrl}/api/sync`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Idempotency-Key': 'sync_key_init_1',
        },
        body: JSON.stringify({
          shopName: 'Madina Kirana Store',
          sharingPreference: 'whatsapp',
          products: [
            { id: 'prod_1', name: 'Basmati Rice', type: 'loose', price: 320, costPrice: 280, stock: 40, lowLimit: 5 },
            { id: 'prod_del', name: 'Temp Biscuit', type: 'packed', price: 50, costPrice: 40, stock: 20, lowLimit: 5 },
          ],
          bills: [
            {
              id: 'B-1001',
              date: '2026-02-01T10:00:00Z',
              paymentMode: 'Udhar',
              customerName: 'Bilal',
              customerId: 'cust_1',
              total: 640,
              paidAmount: 200,
              totalProfit: 80,
              items: [{ productId: 'prod_1', name: 'Basmati Rice', type: 'loose', qty: 2, qtyLabel: '2 kg', rate: 320, costPrice: 280, total: 640, profit: 80 }],
            },
          ],
          customers: [
            {
              id: 'cust_1',
              name: 'Bilal',
              phone: '03001112233',
              portalCode: 'BIL-1001',
              balance: 440,
              ledger: [
                { id: 'tx_bill_1', type: 'bill', date: '2026-02-01T10:00:00Z', amount: 640, billId: 'B-1001', entrySource: 'pos_bill', attachmentId: 'att_bill_1', attachmentType: 'AUTO_RECEIPT' },
                { id: 'tx_pay_1', type: 'payment', date: '2026-02-01T10:00:01Z', amount: 200, billId: 'B-1001', entrySource: 'payment' },
                { id: 'tx_manual_1', type: 'bill', date: '2026-02-02T11:00:00Z', amount: 300, entrySource: 'manual_udhar', note: 'Handwritten Parchee', attachmentId: 'att_manual_1', attachmentType: 'MANUAL_UDHAR_BILL' },
              ],
            },
            {
              id: 'cust_2',
              name: 'Zain',
              phone: '',
              portalCode: 'ZAI-2002',
              balance: 500,
              ledger: [
                { id: 'tx_c2_1', type: 'bill', date: '2026-02-02T12:00:00Z', amount: 500, attachmentId: 'att_c2_1', attachmentType: 'MANUAL_UDHAR_BILL' },
              ],
            },
          ],
        }),
      });
      assert.equal(res.status, 200);
      const data = await res.json();
      assert.ok(data.storeId);
      assert.ok(data.syncSecret);
      assert.equal(typeof data.activeTokens, 'object');
      storeId = data.storeId;
      device1Secret = data.syncSecret;
    });

    await test('Sync idempotency deduplicates replay and empty sync never overwrites server records', async () => {
      const replayRes = await fetch(`${baseUrl}/api/sync`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Store-Id': storeId,
          Authorization: `Bearer ${device1Secret}`,
          'X-Idempotency-Key': 'sync_key_init_1',
        },
        body: JSON.stringify({ products: [], customers: [], bills: [] }),
      });
      assert.equal(replayRes.status, 200);
      const replayJson = await replayRes.json();
      assert.equal(replayJson.deduplicated, true);

      // Even with a fresh key, sending empty arrays must NOT erase cloud products/customers/bills
      const emptySyncRes = await fetch(`${baseUrl}/api/sync`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Store-Id': storeId,
          Authorization: `Bearer ${device1Secret}`,
          'X-Idempotency-Key': 'sync_key_empty_non_destructive',
        },
        body: JSON.stringify({ products: [], customers: [], bills: [] }),
      });
      assert.equal(emptySyncRes.status, 200);

      const restoreRes = await fetch(`${baseUrl}/api/store/restore`, {
        headers: { 'X-Store-Id': storeId, Authorization: `Bearer ${device1Secret}` },
      });
      assert.equal(restoreRes.status, 200);
      const restoreData = await restoreRes.json();
      assert.equal(restoreData.restore.products.length, 2);
      assert.equal(restoreData.restore.customers.length, 2);
      assert.equal(restoreData.restore.bills.length, 1);
    });

    await test('Product deletion tombstone prevents deleted product resurrection on stale sync', async () => {
      const delRes = await fetch(`${baseUrl}/api/products/prod_del/delete`, {
        method: 'POST',
        headers: { 'X-Store-Id': storeId, Authorization: `Bearer ${device1Secret}` },
      });
      assert.equal(delRes.status, 200);

      // Another offline device sends stale product list still containing prod_del
      const staleSync = await fetch(`${baseUrl}/api/sync`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Store-Id': storeId,
          Authorization: `Bearer ${device1Secret}`,
          'X-Idempotency-Key': 'sync_key_stale_device',
        },
        body: JSON.stringify({
          products: [
            { id: 'prod_1', name: 'Basmati Rice', type: 'loose', price: 320, costPrice: 280, stock: 40, lowLimit: 5 },
            { id: 'prod_del', name: 'Temp Biscuit', type: 'packed', price: 50, costPrice: 40, stock: 20, lowLimit: 5 },
          ],
          customers: [],
          bills: [],
        }),
      });
      assert.equal(staleSync.status, 200);

      const restoreRes = await fetch(`${baseUrl}/api/store/restore`, {
        headers: { 'X-Store-Id': storeId, Authorization: `Bearer ${device1Secret}` },
      });
      const { restore } = await restoreRes.json();
      assert.equal(restore.products.some((p: { id: string }) => p.id === 'prod_del'), false);
      assert.ok(restore.deletedProductIds.includes('prod_del'));
    });

    // 3. Attachments Upload (JSON & Binary) + Idempotency
    await test('Attachments sync via JSON & binary upload and respect customer/transaction isolation', async () => {
      const jsonSyncRes = await fetch(`${baseUrl}/api/attachments/sync`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Store-Id': storeId,
          Authorization: `Bearer ${device1Secret}`,
        },
        body: JSON.stringify({
          attachments: [
            {
              id: 'att_bill_1',
              customerId: 'cust_1',
              transactionId: 'tx_bill_1',
              billId: 'B-1001',
              type: 'AUTO_RECEIPT',
              mimeType: 'image/jpeg',
              dataUrl: SAMPLE_JPEG_DATA_URL,
              width: 1,
              height: 1,
              createdAt: '2026-02-01T10:00:00Z',
            },
            {
              id: 'att_c2_1',
              customerId: 'cust_2',
              transactionId: 'tx_c2_1',
              type: 'MANUAL_UDHAR_BILL',
              mimeType: 'image/jpeg',
              dataUrl: SAMPLE_JPEG_DATA_URL,
              width: 1,
              height: 1,
              createdAt: '2026-02-02T12:00:00Z',
            },
          ],
        }),
      });
      assert.equal(jsonSyncRes.status, 200);
      const syncJson = await jsonSyncRes.json();
      assert.deepEqual(syncJson.syncedIds.sort(), ['att_bill_1', 'att_c2_1']);

      // Binary upload for manual Udhar bill
      const binRes = await fetch(`${baseUrl}/api/attachments/upload`, {
        method: 'POST',
        headers: {
          'Content-Type': 'image/jpeg',
          'X-Store-Id': storeId,
          Authorization: `Bearer ${device1Secret}`,
          'X-Attachment-Id': 'att_manual_1',
          'X-Customer-Id': 'cust_1',
          'X-Transaction-Id': 'tx_manual_1',
          'X-Attachment-Type': 'MANUAL_UDHAR_BILL',
        },
        body: Buffer.from(SAMPLE_JPEG_BASE64, 'base64'),
      });
      assert.equal(binRes.status, 200);
      const binJson = await binRes.json();
      assert.deepEqual(binJson.syncedIds, ['att_manual_1']);
    });

    // 4. Phone OTP Provider Gate + Registration, Lockout, Replay Prevention, Multi-Device & Key Recovery
    await test('Phone OTP fails closed (503) when no real SMS provider or only placeholder credentials exist', async () => {
      const cfgRes = await fetch(`${baseUrl}/api/config`);
      assert.equal(cfgRes.status, 200);
      const cfg = await cfgRes.json();
      assert.equal(cfg.smsConfigured, false);

      const unconfRes = await fetch(`${baseUrl}/api/auth/request-otp`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ phone: '03001234567', purpose: 'register' }),
      });
      assert.equal(unconfRes.status, 503);

      // Placeholder values must never be treated as valid Twilio credentials
      process.env.TWILIO_ACCOUNT_SID = 'MY_TWILIO_SID';
      process.env.TWILIO_AUTH_TOKEN = 'MY_TWILIO_TOKEN';
      process.env.TWILIO_FROM_NUMBER = 'MY_FROM_NUMBER';
      const placeholderCfg = await (await fetch(`${baseUrl}/api/config`)).json();
      assert.equal(placeholderCfg.smsConfigured, false);
      const placeholderRes = await fetch(`${baseUrl}/api/auth/request-otp`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ phone: '03001234567', purpose: 'register' }),
      });
      assert.equal(placeholderRes.status, 503);
      delete process.env.TWILIO_ACCOUNT_SID;
      delete process.env.TWILIO_AUTH_TOKEN;
      delete process.env.TWILIO_FROM_NUMBER;
    });

    let recoveryKey = '';
    let device2Secret = '';
    let device2Id = '';

    await test('Phone OTP registration handles rate limiting/attempt limits, replay protection, and links existing store', async () => {
      process.env.KHATAPOS_TEST_MODE = '1';
      process.env.KHATAPOS_ALLOW_OTP_PREVIEW = '1';
      const otpReq = await fetch(`${baseUrl}/api/auth/request-otp`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ phone: '03001234567', purpose: 'register' }),
      });
      assert.equal(otpReq.status, 200);
      const otpData = await otpReq.json();
      assert.equal(otpData.phoneE164, '+923001234567');
      assert.ok(otpData.challengeId);
      assert.ok(otpData.devOtpPreview);

      // Verify wrong OTP lockout on a separate challenge
      const lockReq = await fetch(`${baseUrl}/api/auth/request-otp`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ phone: '03007778899', purpose: 'register' }),
      });
      const lockData = await lockReq.json();
      for (let i = 0; i < 5; i += 1) {
        const failRes = await fetch(`${baseUrl}/api/auth/verify-otp`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            phone: '03007778899',
            challengeId: lockData.challengeId,
            otp: '000000',
            purpose: 'register',
          }),
        });
        assert.equal(failRes.status, 401);
      }
      const sixthFail = await fetch(`${baseUrl}/api/auth/verify-otp`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          phone: '03007778899',
          challengeId: lockData.challengeId,
          otp: '000000',
          purpose: 'register',
        }),
      });
      assert.equal(sixthFail.status, 429);

      // Register real phone number linking the existing store
      const verifyRes = await fetch(`${baseUrl}/api/auth/verify-otp`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Store-Id': storeId,
          Authorization: `Bearer ${device1Secret}`,
        },
        body: JSON.stringify({
          phone: '03001234567',
          challengeId: otpData.challengeId,
          otp: otpData.devOtpPreview,
          purpose: 'register',
          deviceName: 'Counter Android',
          ownerName: 'Haji Tariq',
        }),
      });
      assert.equal(verifyRes.status, 200);
      const auth = await verifyRes.json();
      assert.equal(auth.storeId, storeId);
      assert.ok(auth.recoveryKey.startsWith('KP-'));
      recoveryKey = auth.recoveryKey;
      device1Secret = auth.syncSecret;

      // Replay attempt on same OTP challenge must fail
      const replayOtp = await fetch(`${baseUrl}/api/auth/verify-otp`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          phone: '03001234567',
          challengeId: otpData.challengeId,
          otp: otpData.devOtpPreview,
          purpose: 'register',
        }),
      });
      assert.equal(replayOtp.status, 400);

      // Duplicate phone registration must be blocked
      const dupReq = await fetch(`${baseUrl}/api/auth/request-otp`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ phone: '+923001234567', purpose: 'register' }),
      });
      assert.equal(dupReq.status, 409);
    });

    await test('Multi-device login restores full products, Khata, bills & receipts, and device revocation blocks revoked device immediately', async () => {
      const loginOtpRes = await fetch(`${baseUrl}/api/auth/request-otp`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ phone: '+923001234567', purpose: 'login' }),
      });
      const loginOtp = await loginOtpRes.json();

      const loginVerifyRes = await fetch(`${baseUrl}/api/auth/verify-otp`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          phone: '+923001234567',
          challengeId: loginOtp.challengeId,
          otp: loginOtp.devOtpPreview,
          purpose: 'login',
          deviceName: 'Owner Home Phone',
        }),
      });
      assert.equal(loginVerifyRes.status, 200);
      const d2Auth = await loginVerifyRes.json();
      assert.equal(d2Auth.storeId, storeId);
      device2Secret = d2Auth.syncSecret;
      device2Id = d2Auth.deviceId;

      // Verify full reinstall restore payload includes products, customers, bills, AND attachments
      assert.equal(d2Auth.restore.products.length, 1);
      assert.equal(d2Auth.restore.customers.length, 2);
      assert.equal(d2Auth.restore.bills.length, 1);
      assert.equal(d2Auth.restore.attachments.length, 3);

      // Device 1 lists devices and revokes Device 2
      const listRes = await fetch(`${baseUrl}/api/auth/devices`, {
        headers: { 'X-Store-Id': storeId, Authorization: `Bearer ${device1Secret}` },
      });
      const listData = await listRes.json();
      assert.equal(listData.devices.filter((d: { revokedAt?: string | null }) => !d.revokedAt).length, 2);

      const revokeRes = await fetch(`${baseUrl}/api/auth/devices/${encodeURIComponent(device2Id)}/revoke`, {
        method: 'POST',
        headers: { 'X-Store-Id': storeId, Authorization: `Bearer ${device1Secret}` },
      });
      assert.equal(revokeRes.status, 200);

      // Device 2 secret is now immediately rejected
      const d2Blocked = await fetch(`${baseUrl}/api/store/restore`, {
        headers: { 'X-Store-Id': storeId, Authorization: `Bearer ${device2Secret}` },
      });
      assert.equal(d2Blocked.status, 401);

      // Device 1 still works
      const d1Ok = await fetch(`${baseUrl}/api/store/restore`, {
        headers: { 'X-Store-Id': storeId, Authorization: `Bearer ${device1Secret}` },
      });
      assert.equal(d1Ok.status, 200);
    });

    await test('Recovery Key login restores full store and key rotation invalidates prior key', async () => {
      const badRec = await fetch(`${baseUrl}/api/auth/recover-key`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ phone: '03001234567', recoveryKey: 'KP-WRONG-0000-1111' }),
      });
      assert.equal(badRec.status, 401);

      const recRes = await fetch(`${baseUrl}/api/auth/recover-key`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ phone: '03001234567', recoveryKey, deviceName: 'Recovered Tablet' }),
      });
      assert.equal(recRes.status, 200);
      const recData = await recRes.json();
      assert.equal(recData.storeId, storeId);
      const tabletSecret = recData.syncSecret;

      const rotRes = await fetch(`${baseUrl}/api/auth/rotate-recovery-key`, {
        method: 'POST',
        headers: { 'X-Store-Id': storeId, Authorization: `Bearer ${device1Secret}` },
      });
      assert.equal(rotRes.status, 200);
      const { recoveryKey: newKey } = await rotRes.json();
      assert.notEqual(newKey, recoveryKey);

      // Old recovery key no longer works
      const oldKeyTry = await fetch(`${baseUrl}/api/auth/recover-key`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ phone: '03001234567', recoveryKey }),
      });
      assert.equal(oldKeyTry.status, 401);

      // Logout revokes tablet session cleanly
      const logoutRes = await fetch(`${baseUrl}/api/auth/logout`, {
        method: 'POST',
        headers: { 'X-Store-Id': storeId, Authorization: `Bearer ${tabletSecret}` },
      });
      assert.equal(logoutRes.status, 200);
      const afterLogout = await fetch(`${baseUrl}/api/auth/devices`, {
        headers: { 'X-Store-Id': storeId, Authorization: `Bearer ${tabletSecret}` },
      });
      assert.equal(afterLogout.status, 401);
    });

    // 5. Permanent Customer Ledger Links, Portal Live Updates, Attachments & Cross-Store Isolation
    await test('Customer share link is permanent, isolates single customer & attachments, and revokes cleanly', async () => {
      const linkRes = await fetch(`${baseUrl}/api/customers/cust_1/share-link`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Store-Id': storeId,
          Authorization: `Bearer ${device1Secret}`,
        },
        body: JSON.stringify({ regenerate: false }),
      });
      assert.equal(linkRes.status, 200);
      const linkData = await linkRes.json();
      assert.equal(linkData.permanent, true);
      assert.equal(linkData.expiresAt, null);
      const cust1Token = linkData.token;

      // Public JSON portal returns cust_1 ledger and attachments list
      const portalJsonRes = await fetch(`${baseUrl}/api/shared-ledger?token=${encodeURIComponent(cust1Token)}`);
      assert.equal(portalJsonRes.status, 200);
      const portalJson = await portalJsonRes.json();
      assert.equal(portalJson.customerName, 'Bilal');
      assert.equal(portalJson.accounting.netBalance, 740);
      assert.ok(portalJson.availableAttachmentIds.includes('att_bill_1'));
      assert.ok(portalJson.availableAttachmentIds.includes('att_manual_1'));
      assert.equal(portalJson.availableAttachmentIds.includes('att_c2_1'), false);

      // Customer 1 token CANNOT read Customer 2 attachment
      const crossCustAtt = await fetch(
        `${baseUrl}/api/shared-ledger/attachment?token=${encodeURIComponent(cust1Token)}&attachmentId=att_c2_1`
      );
      assert.equal(crossCustAtt.status, 404);

      // Raw binary image stream works for customer 1 attachment
      const rawAtt = await fetch(
        `${baseUrl}/api/shared-ledger/attachment?token=${encodeURIComponent(cust1Token)}&attachmentId=att_manual_1&raw=1`
      );
      assert.equal(rawAtt.status, 200);
      assert.equal(rawAtt.headers.get('content-type'), 'image/jpeg');
      const rawBuf = Buffer.from(await rawAtt.arrayBuffer());
      assert.equal(rawBuf.toString('base64'), SAMPLE_JPEG_BASE64);

      // HTML portal includes Auto-updating badge, 12s polling & attachment preview modal
      const htmlRes = await fetch(`${baseUrl}/shared-ledger?token=${encodeURIComponent(cust1Token)}`);
      assert.equal(htmlRes.status, 200);
      const html = await htmlRes.text();
      assert.ok(html.includes('Auto-updating'));
      assert.ok(html.includes('Ration Taken (Manual Udhar)'));
      assert.ok(html.includes('/api/shared-ledger?token='));
      assert.ok(html.includes('fetchLatest(false)') && html.includes('12000'));

      // Store B isolation check: Store B cannot access Store A attachments or data
      const storeBRes = await fetch(`${baseUrl}/api/sync`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Idempotency-Key': 'sync_store_b' },
        body: JSON.stringify({ shopName: 'Other Store', products: [], customers: [], bills: [] }),
      });
      const storeB = await storeBRes.json();
      const crossStoreAtt = await fetch(`${baseUrl}/api/attachments/att_bill_1`, {
        headers: { 'X-Store-Id': storeB.storeId, Authorization: `Bearer ${storeB.syncSecret}` },
      });
      assert.equal(crossStoreAtt.status, 404);

      // Owner revokes customer 1 link -> portal immediately 404s
      const revokeLink = await fetch(`${baseUrl}/api/customers/cust_1/share-link/revoke`, {
        method: 'POST',
        headers: { 'X-Store-Id': storeId, Authorization: `Bearer ${device1Secret}` },
      });
      assert.equal(revokeLink.status, 200);
      assert.equal(
        (await fetch(`${baseUrl}/api/shared-ledger?token=${encodeURIComponent(cust1Token)}`)).status,
        404
      );
      assert.equal(
        (await fetch(`${baseUrl}/shared-ledger?token=${encodeURIComponent(cust1Token)}`)).status,
        404
      );
    });

    // 6. Health, Backups & Account Deletion
    await test('SQLite snapshot backup succeeds, /api/health reports connected, and DELETE /api/account erases store cleanly', async () => {
      const snapRes = await fetch(`${baseUrl}/api/backup/snapshot`, {
        method: 'POST',
        headers: { 'X-Store-Id': storeId, Authorization: `Bearer ${device1Secret}` },
      });
      assert.equal(snapRes.status, 200);
      const snapJson = await snapRes.json();
      assert.ok(snapJson.snapshot.sizeBytes > 0);
      assert.ok(snapJson.snapshots.length >= 1);

      const healthRes = await fetch(`${baseUrl}/api/health`);
      assert.equal(healthRes.status, 200);
      const health = await healthRes.json();
      assert.equal(health.db, 'connected');
      assert.ok(health.snapshotCount >= 1);

      const delAcc = await fetch(`${baseUrl}/api/account`, {
        method: 'DELETE',
        headers: { 'X-Store-Id': storeId, Authorization: `Bearer ${device1Secret}` },
      });
      assert.equal(delAcc.status, 200);

      const restoreAfterDelete = await fetch(`${baseUrl}/api/store/restore`, {
        headers: { 'X-Store-Id': storeId, Authorization: `Bearer ${device1Secret}` },
      });
      assert.equal(restoreAfterDelete.status, 401);
    });

    console.log(`\nAll ${passed} KhataPOS automated tests passed!`);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    fs.rmSync(tempDataDir, { recursive: true, force: true });
  }
}

runTests().catch((err) => {
  console.error(err);
  process.exit(1);
});

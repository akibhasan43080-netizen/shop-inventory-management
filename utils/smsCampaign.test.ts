import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildCustomerLedgerSmsRecipients,
  buildDueSmsRecipients,
  buildSmsUri,
  countSmsSegments,
  formatSmsPresetText,
  isValidSmsMobileNumber,
  normalizeSmsPhoneInput,
} from './smsCampaign';
import type {
  DueRecord,
  GeneralCustomerSaleRecord,
  SpecialCustomer,
} from '../types/inventory';

test('normalizeSmsPhoneInput handles Bangla numerals, dashes, spaces, and +880 prefix', () => {
  assert.equal(normalizeSmsPhoneInput('০১৭১১-৮৪৯২০১'), '01711849201');
  assert.equal(normalizeSmsPhoneInput('+880 1711-849201'), '01711849201');
  assert.equal(normalizeSmsPhoneInput('8801819330412'), '01819330412');
  assert.equal(normalizeSmsPhoneInput('+44 7911 123456'), '+447911123456');
  assert.equal(normalizeSmsPhoneInput('   '), '');
});

test('isValidSmsMobileNumber validates BD mobile and rejects invalid/short values', () => {
  assert.equal(isValidSmsMobileNumber('01711-849201'), true);
  assert.equal(isValidSmsMobileNumber('০১৯১৪৭৭২১৯০'), true);
  assert.equal(isValidSmsMobileNumber('+8801819330412'), true);
  assert.equal(isValidSmsMobileNumber('+447911123456'), true);
  assert.equal(isValidSmsMobileNumber('01211849201'), false); // invalid BD prefix 012
  assert.equal(isValidSmsMobileNumber('01711'), false); // too short
  assert.equal(isValidSmsMobileNumber('Karim Mia'), false); // letters only
});

test('buildDueSmsRecipients merges duplicate due records by phone/name and retains phone-less customers', () => {
  const sampleDues: DueRecord[] = [
    {
      id: 'due-1',
      receipt_number: 'REC-1001',
      customer_name: 'Farhana Chowdhury',
      customer_phone: '01711-849201',
      product_name: 'Sharee',
      quantity: 1,
      total_bill_bdt: 10000,
      paid_amount_bdt: 6000,
      due_amount_bdt: 4000,
      initial_due_bdt: 4000,
      payment_method: 'CASH',
      status: 'PENDING',
      payments: [],
      created_at: '2026-01-01T10:00:00.000Z',
      updated_at: '2026-01-01T10:00:00.000Z',
    },
    {
      id: 'due-2',
      receipt_number: 'REC-1002',
      customer_name: 'Farhana',
      customer_phone: '01711849201',
      product_name: 'Kurti',
      quantity: 1,
      total_bill_bdt: 3000,
      paid_amount_bdt: 2000,
      due_amount_bdt: 1000,
      initial_due_bdt: 1000,
      payment_method: 'BKASH',
      status: 'PENDING',
      payments: [],
      created_at: '2026-01-02T10:00:00.000Z',
      updated_at: '2026-01-02T10:00:00.000Z',
    },
    {
      id: 'due-3',
      receipt_number: 'REC-1003',
      customer_name: 'Karim Mia',
      customer_phone: '',
      product_name: 'Panjabi',
      quantity: 1,
      total_bill_bdt: 3200,
      paid_amount_bdt: 1200,
      due_amount_bdt: 2000,
      initial_due_bdt: 2000,
      payment_method: 'CASH',
      status: 'PENDING',
      payments: [],
      created_at: '2026-01-03T10:00:00.000Z',
      updated_at: '2026-01-03T10:00:00.000Z',
    },
  ];

  const recipients = buildDueSmsRecipients(sampleDues);
  assert.equal(recipients.length, 2);

  const farhana = recipients.find(r => r.displayName.includes('Farhana'));
  assert.ok(farhana);
  assert.equal(farhana.hasSavedPhone, true);
  assert.equal(farhana.normalizedPhone, '01711849201');
  assert.equal(farhana.dueAmountBDT, 5000);
  assert.deepEqual(farhana.dueIds, ['due-1', 'due-2']);

  const karim = recipients.find(r => r.displayName === 'Karim Mia');
  assert.ok(karim);
  assert.equal(karim.hasSavedPhone, false);
  assert.equal(karim.normalizedPhone, '');
  assert.equal(karim.dueAmountBDT, 2000);
  assert.deepEqual(karim.dueIds, ['due-3']);
});

test('buildCustomerLedgerSmsRecipients merges special & general customers and surfaces memo-only customers without phone', () => {
  const specials: SpecialCustomer[] = [
    {
      id: 'sc-1',
      name: 'Tanvir Ahmed',
      phone: '01819-330412',
      transactions: [
        {
          id: 'tx-1',
          receipt_number: 'REC-5001',
          product_name: 'Linen Shirt',
          quantity: 1,
          total_bill_bdt: 2650,
          paid_amount_bdt: 2650,
          due_amount_bdt: 0,
          payment_method: 'CASH',
          created_at: '2026-01-01T10:00:00.000Z',
        },
      ],
      created_at: '2026-01-01T10:00:00.000Z',
      updated_at: '2026-01-01T10:00:00.000Z',
    },
  ];

  const generalSales: GeneralCustomerSaleRecord[] = [
    {
      id: 'gcs-1',
      receipt_number: 'REC-5002',
      customer_ref: '01819-330412 · Tanvir Ahmed',
      customer_name: 'Tanvir Ahmed',
      customer_phone: '01819-330412',
      sku: 'SKU-1',
      product_name: 'Panjabi',
      quantity: 1,
      unit_price_bdt: 3200,
      discount_amount_bdt: 0,
      total_bill_bdt: 3200,
      paid_amount_bdt: 3200,
      due_amount_bdt: 0,
      payment_method: 'CASH',
      created_at: '2026-01-02T10:00:00.000Z',
    },
    {
      id: 'gcs-2',
      receipt_number: 'REC-5003',
      customer_ref: 'রফিকুল (ব্যাগ নিতে আসবে)',
      customer_name: 'রফিকুল (ব্যাগ নিতে আসবে)',
      customer_phone: '',
      sku: 'SKU-2',
      product_name: 'Kurti',
      quantity: 1,
      unit_price_bdt: 3200,
      discount_amount_bdt: 0,
      total_bill_bdt: 3200,
      paid_amount_bdt: 3200,
      due_amount_bdt: 0,
      payment_method: 'CASH',
      created_at: '2026-01-03T10:00:00.000Z',
    },
  ];

  const recipients = buildCustomerLedgerSmsRecipients(specials, generalSales, []);
  assert.equal(recipients.length, 2);

  const tanvir = recipients.find(r => r.sourceType === 'SPECIAL');
  assert.ok(tanvir);
  assert.deepEqual(tanvir.generalSaleIds, ['gcs-1']);
  assert.deepEqual(tanvir.specialCustomerIds, ['sc-1']);
  assert.equal(tanvir.hasSavedPhone, true);

  const rafiqul = recipients.find(r => r.sourceType === 'GENERAL');
  assert.ok(rafiqul);
  assert.equal(rafiqul.hasSavedPhone, false);
  assert.deepEqual(rafiqul.generalSaleIds, ['gcs-2']);
});

test('buildSmsUri formats cross-platform SMS URIs cleanly and deduplicates numbers', () => {
  const singleAndroid = buildSmsUri({
    phones: ['01711-849201'],
    body: 'Hello Eid Mubarak!',
    isAppleDevice: false,
  });
  assert.equal(singleAndroid, 'sms:01711849201?body=Hello%20Eid%20Mubarak!');

  const multiAndroid = buildSmsUri({
    phones: ['01711-849201', '+8801711849201', '01819330412'],
    body: 'ঈদ মোবারক',
    isAppleDevice: false,
  });
  assert.equal(
    multiAndroid,
    `sms:01711849201,01819330412?body=${encodeURIComponent('ঈদ মোবারক')}`
  );

  const singleApple = buildSmsUri({
    phones: ['01711849201'],
    body: 'Test',
    isAppleDevice: true,
  });
  assert.equal(singleApple, 'sms:01711849201&body=Test');

  const multiApple = buildSmsUri({
    phones: ['01711849201', '01819330412'],
    body: 'Test',
    isAppleDevice: true,
  });
  assert.equal(multiApple, 'sms:/open?addresses=01711849201,01819330412&body=Test');

  assert.equal(buildSmsUri({ phones: ['01711849201'], body: '' }), 'sms:01711849201');
  assert.equal(
    buildSmsUri({ phones: ['01711849201', '01819330412'], body: '', isAppleDevice: true }),
    'sms:/open?addresses=01711849201,01819330412'
  );
  assert.equal(buildSmsUri({ phones: [], body: 'Empty' }), '');
});

test('countSmsSegments accurately counts ASCII/GSM-7 vs Bangla Unicode segments', () => {
  const enShort = countSmsSegments('Eid Mubarak from Arshod');
  assert.equal(enShort.isUnicode, false);
  assert.equal(enShort.segments, 1);

  const bnShort = countSmsSegments('ঈদ মোবারক');
  assert.equal(bnShort.isUnicode, true);
  assert.equal(bnShort.segments, 1);

  const bnLong = countSmsSegments('অ'.repeat(75));
  assert.equal(bnLong.isUnicode, true);
  assert.equal(bnLong.segments, 2);
});

test('formatSmsPresetText fills placeholders for single customer and omits them for bulk', () => {
  const single = formatSmsPresetText({
    presetId: 'due_reminder',
    language: 'en',
    singleRecipient: { displayName: 'Farhana', dueAmountBDT: 4500 },
  });
  assert.match(single, /Farhana/);
  assert.match(single, /4,500/);

  const multi = formatSmsPresetText({
    presetId: 'eid_campaign',
    language: 'bn',
    singleRecipient: null,
  });
  assert.ok(!multi.includes('{name}'));
  assert.ok(!multi.includes('{due}'));
});

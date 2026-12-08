import assert from 'node:assert/strict';
import test from 'node:test';
import {
  createInstallments,
  createRecurringInstallments,
  splitSalePayment,
} from '../src/finance/installments.js';
import {
  createBoletoFileDataUrl,
  createBoletoInputContent,
  createGeminiBoletoRequest,
  BOLETO_PROMPT,
  MAX_BOLETO_FILE_SIZE_BYTES,
  parseGeminiBoletoResponse,
} from '../src/finance/boleto-input.js';

test('divides saldo in exact cents and starts each installment on the same day', () => {
  const installments = createInstallments(
    1000,
    3,
    new Date('2026-01-15T00:00:00.000Z')
  );

  assert.deepEqual(
    installments.map((item) => item.amountCents),
    [334, 333, 333]
  );
  assert.deepEqual(
    installments.map((item) => item.dueDate.toISOString().slice(0, 10)),
    ['2026-01-15', '2026-02-15', '2026-03-15']
  );
  assert.equal(
    installments.reduce((total, item) => total + item.amountCents, 0),
    1000
  );
});

test('clamps month-end dates without drifting later installments', () => {
  const installments = createInstallments(
    300,
    3,
    new Date('2026-01-31T00:00:00.000Z')
  );

  assert.deepEqual(
    installments.map((item) => item.dueDate.toISOString().slice(0, 10)),
    ['2026-01-31', '2026-02-28', '2026-03-31']
  );
});

test('rejects invalid installment inputs', () => {
  assert.throws(() => createInstallments(100, 0, new Date()), RangeError);
  assert.throws(() => createInstallments(100, 121, new Date()), RangeError);
  assert.throws(() => createInstallments(0, 1, new Date()), RangeError);
});

test('splits a sale into a 50% entry and balance without losing cents', () => {
  const split = splitSalePayment(1001);

  assert.deepEqual(split, { downPaymentCents: 501, balanceDueCents: 500 });
  assert.equal(split.downPaymentCents + split.balanceDueCents, 1001);
  assert.throws(() => splitSalePayment(1), RangeError);
});

test('builds Gemini multimodal requests for images and PDFs', () => {
  const image = createGeminiBoletoRequest('data:image/jpeg;base64,SGVsbG8=');
  assert.deepEqual(image.contents[0].parts[0], { text: BOLETO_PROMPT });
  assert.equal('responseSchema' in image.generationConfig, false);
  assert.equal(BOLETO_PROMPT, 'Você é um leitor de boletos bancários brasileiros.\nAnalise esta imagem e retorne APENAS um JSON com:\nlinha_digitavel, codigo_barras, valor, vencimento, beneficiario.\nSe não conseguir ler, retorne {"erro": "nao_identificado"}');
  assert.deepEqual(image.contents[0].parts[1], {
    inlineData: { mimeType: 'image/jpeg', data: 'SGVsbG8=' },
  });
  assert.equal(image.generationConfig.responseMimeType, 'application/json');

  const pdf = createGeminiBoletoRequest('data:application/pdf;base64,JVBERg==');
  assert.deepEqual(pdf.contents[0].parts[1], {
    inlineData: { mimeType: 'application/pdf', data: 'JVBERg==' },
  });
});

test('parses Gemini boleto data and surfaces blocked or malformed responses', () => {
  const boleto = {
    beneficiario: 'Fornecedor',
    valor: 'R$ 125,50',
    vencimento: '10/10/2026',
    linha_digitavel: '123',
    codigo_barras: '456',
  };
  assert.deepEqual(
    parseGeminiBoletoResponse({
      candidates: [{ content: { parts: [{ text: JSON.stringify(boleto) }] } }],
    }),
    {
      description: 'Fornecedor',
      amount: 125.5,
      dueDate: '2026-10-10',
      digitableLine: '123',
      barcode: '456',
    },
  );
  assert.throws(
    () => parseGeminiBoletoResponse({
      candidates: [{ content: { parts: [{ text: JSON.stringify({ erro: 'nao_identificado' }) }] } }],
    }),
    /Boleto não identificado/,
  );
  assert.throws(
    () => parseGeminiBoletoResponse({ promptFeedback: { blockReason: 'SAFETY' } }),
    /SAFETY/,
  );
  assert.throws(
    () => parseGeminiBoletoResponse({ candidates: [{ content: { parts: [{ text: '{' }] } }] }),
    /formato inválido/,
  );
});

test('retains the OpenAI PDF content format and rejects unsupported boleto data', () => {
  assert.deepEqual(
    createBoletoInputContent('data:application/pdf;base64,JVBERg=='),
    {
      type: 'input_file',
      filename: 'boleto.pdf',
      file_data: 'data:application/pdf;base64,JVBERg==',
      detail: 'high',
    },
  );
  assert.throws(() => createGeminiBoletoRequest('data:text/plain;base64,SGVsbG8='), RangeError);
});

test('converts bounded multipart boleto files on the backend', () => {
  assert.equal(
    createBoletoFileDataUrl({
      mimeType: 'image/jpeg',
      name: 'boleto.jpg',
      buffer: Buffer.from('image'),
    }),
    'data:image/jpeg;base64,aW1hZ2U=',
  );
  assert.equal(
    createBoletoFileDataUrl({
      mimeType: 'application/pdf',
      name: 'boleto.pdf',
      buffer: Buffer.from('%PDF'),
    }),
    'data:application/pdf;base64,JVBERg==',
  );
  assert.throws(
    () => createBoletoFileDataUrl({
      mimeType: 'image/jpeg',
      name: 'boleto.jpg',
      buffer: Buffer.alloc(MAX_BOLETO_FILE_SIZE_BYTES + 1),
    }),
    /10 MB/,
  );
  assert.throws(
    () => createBoletoFileDataUrl({
      mimeType: 'text/plain',
      name: 'boleto.txt',
      buffer: Buffer.from('not a boleto image'),
    }),
    RangeError,
  );
});

test('creates complete monthly fixed account schedules', () => {
  const installments = createRecurringInstallments(
    25990,
    12,
    new Date('2026-01-31T00:00:00.000Z'),
    'monthly'
  );

  assert.equal(installments.length, 12);
  assert.equal(
    installments.every((item) => item.amountCents === 25990),
    true
  );
  assert.equal(
    installments[0].dueDate.toISOString().slice(0, 10),
    '2026-01-31'
  );
  assert.equal(
    installments[1].dueDate.toISOString().slice(0, 10),
    '2026-02-28'
  );
  assert.equal(
    installments[11].dueDate.toISOString().slice(0, 10),
    '2026-12-31'
  );
});

test('creates complete annual fixed account schedules', () => {
  const installments = createRecurringInstallments(
    120000,
    3,
    new Date('2028-02-29T00:00:00.000Z'),
    'yearly'
  );

  assert.deepEqual(
    installments.map((item) => item.dueDate.toISOString().slice(0, 10)),
    ['2028-02-29', '2029-02-28', '2030-02-28']
  );
});

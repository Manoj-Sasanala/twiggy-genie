import { describe, expect, it } from 'vitest';
import {
  evaluatePlaceOrderGate,
  isExplicitConfirmation,
  type ActiveConfirmation,
  type TurnMessage,
} from '@/lib/agent/turn-gate';

describe('isExplicitConfirmation (EN + Hinglish)', () => {
  it('accepts unambiguous English and Hinglish confirmations', () => {
    const positives = [
      'yes',
      'Yes, please confirm',
      'go ahead',
      'place order',
      'place it',
      'confirm',
      'haan',
      'haan ji',
      'haan place kar do',
      'pakka, order kar do',
      'theek hai bhej do',
      'bilkul confirm',
    ];
    for (const text of positives) {
      expect(isExplicitConfirmation(text), `Expected true for: "${text}"`).toBe(true);
    }
  });

  it('rejects negations, questions, cart changes, and vague text', () => {
    const negatives = [
      '',
      '   ',
      'no',
      "no don't order",
      'haan wait add coke',
      'yes?',
      'confirm?',
      'something nice',
      'nahi abhi nahi',
      'actually change it to two',
      'cancel',
      'maybe later',
    ];
    for (const text of negatives) {
      expect(isExplicitConfirmation(text), `Expected false for: "${text}"`).toBe(false);
    }
  });
});

describe('evaluatePlaceOrderGate (Review Focus #3 & #4)', () => {
  const now = new Date('2026-12-26T12:00:00Z');
  const future = new Date(now.getTime() + 4 * 60 * 1000);
  const past = new Date(now.getTime() - 10 * 1000);

  const previewMsg = (confId: string, content = 'Here is your order summary.'): TurnMessage => ({
    role: 'assistant',
    content,
    toolCalls: [
      {
        toolName: 'preview_order',
        result: { confirmation_id: confId },
      },
    ],
  });

  const normalConf: ActiveConfirmation = {
    id: 'conf_286',
    totalAmount: 286,
    requiresHighValueConfirm: false,
    expiresAt: future,
    usedAt: null,
  };

  const highValueConf: ActiveConfirmation = {
    id: 'conf_2600',
    totalAmount: 2600,
    requiresHighValueConfirm: true,
    expiresAt: future,
    usedAt: null,
  };

  it('blocks place_order when no prior preview_order exists in history', () => {
    const gate = evaluatePlaceOrderGate([], 'yes', normalConf, null, now);
    expect(gate.allowPlaceOrder).toBe(false);
    expect(gate.allowHighValueConfirm).toBe(false);
    expect(gate.reason).toContain('NO_PRIOR_PREVIEW');
  });

  it('blocks place_order for expired or used confirmations', () => {
    const expired = evaluatePlaceOrderGate(
      [previewMsg('conf_286')],
      'yes',
      { ...normalConf, expiresAt: past },
      null,
      now,
    );
    expect(expired.allowPlaceOrder).toBe(false);
    expect(expired.reason).toContain('CONFIRMATION_EXPIRED');

    const used = evaluatePlaceOrderGate(
      [previewMsg('conf_286')],
      'yes',
      { ...normalConf, usedAt: now },
      null,
      now,
    );
    expect(used.allowPlaceOrder).toBe(false);
    expect(used.reason).toContain('CONFIRMATION_ALREADY_USED');
  });

  it('allows single confirmation for orders <= ₹2,000', () => {
    const gate = evaluatePlaceOrderGate([previewMsg('conf_286')], 'yes', normalConf, null, now);
    expect(gate.allowPlaceOrder).toBe(true);
    expect(gate.allowHighValueConfirm).toBe(false);
  });

  it('allows Hinglish confirmation for orders <= ₹2,000', () => {
    const gate = evaluatePlaceOrderGate(
      [previewMsg('conf_286')],
      'haan place kar do',
      normalConf,
      null,
      now,
    );
    expect(gate.allowPlaceOrder).toBe(true);
    expect(gate.allowHighValueConfirm).toBe(false);
  });

  it('enforces two distinct confirmations for orders > ₹2,000', () => {
    // 1st confirmation after preview -> BLOCKED, must warn and ask again
    const firstHistory: TurnMessage[] = [previewMsg('conf_2600')];
    const firstGate = evaluatePlaceOrderGate(firstHistory, 'yes', highValueConf, null, now);
    expect(firstGate.allowPlaceOrder).toBe(false);
    expect(firstGate.allowHighValueConfirm).toBe(false);
    expect(firstGate.reason).toContain('HIGH_VALUE_SECOND_CONFIRM_REQUIRED');

    // Assistant warns about ₹2,000 threshold, user confirms a second time -> ALLOWED
    const secondHistory: TurnMessage[] = [
      previewMsg('conf_2600'),
      { role: 'user', content: 'yes' },
      {
        role: 'assistant',
        content: 'This order is ₹2,600 (above ₹2,000). Please confirm again to place this high-value order.',
      },
    ];
    const secondGate = evaluatePlaceOrderGate(
      secondHistory,
      'confirm ₹2,600',
      highValueConf,
      null,
      now,
    );
    expect(secondGate.allowPlaceOrder).toBe(true);
    expect(secondGate.allowHighValueConfirm).toBe(true);
  });

  it('supports verified UI confirmAction button flow for normal and high-value orders', () => {
    const normalUi = evaluatePlaceOrderGate(
      [previewMsg('conf_286')],
      '',
      normalConf,
      { confirmationId: 'conf_286' },
      now,
    );
    expect(normalUi.allowPlaceOrder).toBe(true);
    expect(normalUi.allowHighValueConfirm).toBe(false);

    const hvNoAck = evaluatePlaceOrderGate(
      [previewMsg('conf_2600')],
      '',
      highValueConf,
      { confirmationId: 'conf_2600', highValueAck: false },
      now,
    );
    expect(hvNoAck.allowPlaceOrder).toBe(false);

    const hvAck = evaluatePlaceOrderGate(
      [previewMsg('conf_2600')],
      '',
      highValueConf,
      { confirmationId: 'conf_2600', highValueAck: true },
      now,
    );
    expect(hvAck.allowPlaceOrder).toBe(true);
    expect(hvAck.allowHighValueConfirm).toBe(true);
  });
});

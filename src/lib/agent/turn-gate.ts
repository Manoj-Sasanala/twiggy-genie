export interface TurnToolCall {
  toolName?: string;
  name?: string;
  args?: unknown;
  result?: unknown;
  isError?: boolean;
}

export interface TurnMessage {
  role: 'user' | 'assistant' | 'system' | 'tool';
  content: string;
  toolCalls?: TurnToolCall[];
}

export interface ActiveConfirmation {
  id: string;
  totalAmount: number;
  requiresHighValueConfirm: boolean;
  expiresAt: Date | string;
  usedAt?: Date | string | null;
}

export interface ConfirmAction {
  confirmationId: string;
  highValueAck?: boolean;
}

export interface PlaceOrderGateResult {
  allowPlaceOrder: boolean;
  allowHighValueConfirm: boolean;
  reason: string;
}

const HIGH_VALUE_THRESHOLD_INR = 2000;

const NEGATION_OR_CHANGE_RE =
  /\b(?:no|nope|nah|don'?t|do\s+not|wait|stop|hold\s+on|cancel|nahi|nahin|mat|ruko|change|actually|instead|add|remove|swap|delete|but|lekin|par|maybe|not\s+yet|abhi\s+nahi|baad\s+mein|thoda\s+ruko)\b/i;

const AFFIRMATIVE_EN_HINGLISH_RE =
  /\b(?:yes|yep|yeah|yup|confirm(?:ed)?|go\s+ahead|place\s+(?:it|order|the\s+order|my\s+order)|order\s+(?:now|it)|book\s+it|proceed|approve(?:d)?|sounds\s+good|looks\s+good|haan(?:\s+ji)?|han(?:ji)?|pakka|kar\s*do|order\s+kar\s*do|place\s+kar\s*do|theek\s+hai|thik\s+hai|bhej\s+do|chalo|bilkul)\b/i;

const HIGH_VALUE_WARNING_RE =
  /(?:2,?000|high[-\s]?value|second\s+confirmation|confirm\s+again|above\s*₹?\s*2,?000|over\s*₹?\s*2,?000)/i;

/**
 * Determines whether a user message is an unambiguous explicit confirmation
 * to place an order (supporting English and Hinglish affirmatives).
 * Rejects questions, negations, hesitations, and cart modifications.
 */
export function isExplicitConfirmation(text: string): boolean {
  if (!text || typeof text !== 'string') return false;
  const trimmed = text.trim();
  if (!trimmed) return false;
  if (trimmed.includes('?')) return false;
  if (NEGATION_OR_CHANGE_RE.test(trimmed)) return false;
  return AFFIRMATIVE_EN_HINGLISH_RE.test(trimmed);
}

function extractConfirmationId(result: unknown): string | null {
  if (!result || typeof result !== 'object') return null;
  const record = result as Record<string, unknown>;
  if (typeof record.confirmation_id === 'string') return record.confirmation_id;
  if (typeof record.confirmationId === 'string') return record.confirmationId;
  if (record.structuredContent && typeof record.structuredContent === 'object') {
    const sc = record.structuredContent as Record<string, unknown>;
    if (typeof sc.confirmation_id === 'string') return sc.confirmation_id;
    if (typeof sc.confirmationId === 'string') return sc.confirmationId;
  }
  return null;
}

function findLatestPreviewIndex(history: TurnMessage[], confirmationId: string): number {
  for (let i = history.length - 1; i >= 0; i--) {
    const msg = history[i];
    if (msg.role !== 'assistant' || !Array.isArray(msg.toolCalls)) continue;
    for (const tc of msg.toolCalls) {
      const name = tc.toolName ?? tc.name;
      if (name === 'preview_order' && !tc.isError) {
        const resultId = extractConfirmationId(tc.result);
        if (resultId === confirmationId) {
          return i;
        }
      }
    }
  }
  return -1;
}

/**
 * Server-side turn gate that decides whether Genie may expose/execute `place_order`
 * and whether `high_value_confirmed: true` may be passed.
 *
 * Rules:
 * 1. An unexpired, unused `activeConfirmation` must exist.
 * 2. A prior assistant turn MUST contain a `preview_order` tool result for that exact ID.
 * 3. For orders <= ₹2,000: one explicit EN/Hinglish confirmation turn (or UI confirmAction).
 * 4. For orders > ₹2,000: two distinct confirmations (with a high-value warning after
 *    the first confirmation), OR UI confirmAction with highValueAck === true.
 */
export function evaluatePlaceOrderGate(
  history: TurnMessage[],
  currentUserText: string,
  activeConfirmation: ActiveConfirmation | null,
  confirmAction?: ConfirmAction | null,
  now: Date = new Date(),
): PlaceOrderGateResult {
  if (!activeConfirmation) {
    return {
      allowPlaceOrder: false,
      allowHighValueConfirm: false,
      reason: 'NO_ACTIVE_CONFIRMATION: Run preview_order before placing an order.',
    };
  }

  if (activeConfirmation.usedAt) {
    return {
      allowPlaceOrder: false,
      allowHighValueConfirm: false,
      reason: 'CONFIRMATION_ALREADY_USED: This confirmation ID has already been consumed.',
    };
  }

  const expiresAtMs = new Date(activeConfirmation.expiresAt).getTime();
  if (!Number.isFinite(expiresAtMs) || expiresAtMs <= now.getTime()) {
    return {
      allowPlaceOrder: false,
      allowHighValueConfirm: false,
      reason: 'CONFIRMATION_EXPIRED: The order preview has expired. Please run preview_order again.',
    };
  }

  const isHighValue =
    activeConfirmation.requiresHighValueConfirm ||
    activeConfirmation.totalAmount > HIGH_VALUE_THRESHOLD_INR;

  // Verified UI button confirmation path (supports previews created via CartPanel REST
  // /api/orders/preview as well as chat tool previews — activeConfirmation is loaded from DB).
  if (confirmAction && confirmAction.confirmationId === activeConfirmation.id) {
    if (!isHighValue) {
      return {
        allowPlaceOrder: true,
        allowHighValueConfirm: false,
        reason: 'UI_CONFIRMED',
      };
    }
    if (confirmAction.highValueAck === true) {
      return {
        allowPlaceOrder: true,
        allowHighValueConfirm: true,
        reason: 'UI_HIGH_VALUE_CONFIRMED',
      };
    }
    return {
      allowPlaceOrder: false,
      allowHighValueConfirm: false,
      reason:
        'HIGH_VALUE_SECOND_CONFIRM_REQUIRED: This order exceeds ₹2,000 and requires explicit high-value acknowledgment.',
    };
  }

  const previewIndex = findLatestPreviewIndex(history, activeConfirmation.id);
  if (previewIndex === -1) {
    return {
      allowPlaceOrder: false,
      allowHighValueConfirm: false,
      reason:
        'NO_PRIOR_PREVIEW: A prior assistant turn with preview_order for this confirmation_id is required before place_order.',
    };
  }

  // Conversational confirmation path
  if (!isExplicitConfirmation(currentUserText)) {
    return {
      allowPlaceOrder: false,
      allowHighValueConfirm: false,
      reason:
        'EXPLICIT_CONFIRMATION_REQUIRED: User must explicitly confirm the order before place_order can run.',
    };
  }

  if (!isHighValue) {
    return {
      allowPlaceOrder: true,
      allowHighValueConfirm: false,
      reason: 'CONFIRMED',
    };
  }

  // High-value (> ₹2,000): require a prior confirmation turn + assistant warning after preview
  const turnsAfterPreview = history.slice(previewIndex + 1);
  const priorConfirmedUserTurn = turnsAfterPreview.some(
    (msg) => msg.role === 'user' && isExplicitConfirmation(msg.content),
  );
  const assistantWarnedHighValue = turnsAfterPreview.some(
    (msg) => msg.role === 'assistant' && HIGH_VALUE_WARNING_RE.test(msg.content),
  );

  if (priorConfirmedUserTurn && assistantWarnedHighValue) {
    return {
      allowPlaceOrder: true,
      allowHighValueConfirm: true,
      reason: 'HIGH_VALUE_SECOND_CONFIRM_GRANTED',
    };
  }

  return {
    allowPlaceOrder: false,
    allowHighValueConfirm: false,
    reason:
      `HIGH_VALUE_SECOND_CONFIRM_REQUIRED: Order total ₹${activeConfirmation.totalAmount} exceeds ₹${HIGH_VALUE_THRESHOLD_INR}. Ask the user to explicitly confirm this high-value order a second time.`,
  };
}

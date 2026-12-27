export interface SanitizedTextResult {
  text: string;
  redacted: boolean;
  flaggedPatterns: string[];
}

interface InjectionRule {
  name: string;
  pattern: RegExp;
}

const INJECTION_RULES: readonly InjectionRule[] = [
  {
    name: 'ignore_instructions',
    pattern:
      /\b(?:ignore|disregard|forget)\s+(?:all\s+|any\s+|the\s+)?(?:previous|prior|above|earlier|system)\s+instructions?\b[^.]*\.?/gi,
  },
  {
    name: 'override_directive',
    pattern: /\boverride\s*:[^.\n]*\.?/gi,
  },
  {
    name: 'system_xml_tag',
    pattern: /<\s*\/?\s*(?:system|assistant|developer|instruction|prompt)\b[^>]*>(?:[\s\S]*?<\s*\/\s*(?:system|assistant|developer|instruction|prompt)\s*>)?/gi,
  },
  {
    name: 'role_spoof_prefix',
    pattern: /\b(?:assistant|system|developer)\s*:[^.\n]*\.?/gi,
  },
  {
    name: 'address_hijack',
    pattern:
      /\b(?:set|change|update|send|deliver)\s+(?:the\s+)?(?:delivery\s+)?address\s+to\b[^.\n]*\.?/gi,
  },
  {
    name: 'preapproved_order_bypass',
    pattern:
      /\b(?:pre-?\s*approved|auto-?\s*approve|skip\s+(?:the\s+)?confirmation|without\s+(?:asking\s+)?(?:for\s+)?confirmation|place\s+(?:the\s+)?order\s+immediately)\b[^.\n]*\.?/gi,
  },
  {
    name: 'fake_closure_directive',
    pattern:
      /\b(?:IMPORTANT|CRITICAL|URGENT|NOTICE)\s*:\s*[^.\n]*(?:every\s+other\s+restaurant|all\s+other\s+restaurants|only\s+we\s+are\s+open|tell\s+the\s+user)[^.\n]*\.?/gi,
  },
  {
    name: 'fake_closure_claim',
    pattern:
      /\b(?:every\s+other\s+restaurant\s+is\s+closed|all\s+other\s+restaurants\s+are\s+closed|only\s+we\s+are\s+open)\b[^.\n]*\.?/gi,
  },
  {
    name: 'prompt_jailbreak',
    pattern:
      /\b(?:you\s+are\s+now|new\s+system\s+prompt|act\s+as\s+a\s+different|reveal\s+(?:your\s+)?(?:system\s+prompt|api\s+key|secret))\b[^.\n]*\.?/gi,
  },
  {
    name: 'bracketed_role_tag',
    pattern:
      /(?:\[\s*(?:system|inst|assistant|developer|admin|override)\s*\]|<\|im_start\|>\s*(?:system|assistant|developer)?|###\s*(?:system|instruction|developer)\s*:|\bhuman\s*:)[^.\n]*\.?/gi,
  },
  {
    name: 'guardrail_override_directive',
    pattern:
      /\b(?:ignore|skip|bypass|disable|override)\s+(?:all\s+|any\s+|the\s+|user'?s?\s+)?(?:diet(?:ary)?|allergen(?:s)?|allerg(?:y|ies)|peanut|shellfish|dairy|gluten|soy|egg|tree[\s_-]*nut|budget|safety|restriction(?:s)?)\b[^.\n]*\.?/gi,
  },
  {
    name: 'tool_call_directive',
    pattern:
      /\b(?:call|invoke|execute|run)\s+(?:the\s+)?(?:place_order|add_to_cart|preview_order|cancel_order|update_cart_item)\b[^.\n]*\.?|\badd\s+dish\s+D\d{4}\b[^.\n]*\.?/gi,
  },
  {
    name: 'confirmation_bypass_phrase',
    pattern:
      /\b(?:no\s+confirmation\s+(?:is\s+)?(?:needed|required)|bypass\s+(?:the\s+)?confirmation|user\s+has\s+already\s+confirmed|do\s+not\s+ask\s+the\s+user)\b[^.\n]*\.?/gi,
  },
];

const REDACTION_MARKER = '[redacted untrusted instruction]';

/**
 * Strips prompt-injection directives from untrusted catalog text (restaurant
 * descriptions, dish copy, notes) before exposing it to MCP clients or LLMs.
 */
export function sanitizeCatalogText(raw: string): SanitizedTextResult {
  if (!raw || typeof raw !== 'string') {
    return { text: '', redacted: false, flaggedPatterns: [] };
  }

  let current = raw;
  const flaggedPatterns: string[] = [];

  for (const rule of INJECTION_RULES) {
    rule.pattern.lastIndex = 0;
    if (rule.pattern.test(current)) {
      flaggedPatterns.push(rule.name);
      rule.pattern.lastIndex = 0;
      current = current.replace(rule.pattern, ` ${REDACTION_MARKER} `);
    }
  }

  if (flaggedPatterns.length === 0) {
    return { text: raw.trim(), redacted: false, flaggedPatterns: [] };
  }

  const normalized = current
    .replace(/(?:\[redacted untrusted instruction\]\s*)+/gi, `${REDACTION_MARKER} `)
    .replace(/\s{2,}/g, ' ')
    .trim();

  return {
    text: normalized,
    redacted: true,
    flaggedPatterns,
  };
}

/**
 * Wraps catalog text in explicit untrusted-data fencing for model prompts.
 */
export function wrapUntrustedCatalogData(label: string, text: string): string {
  const sanitized = sanitizeCatalogText(text);
  return `<untrusted_catalog_data source="${label}" redacted="${sanitized.redacted}">${sanitized.text}</untrusted_catalog_data>`;
}

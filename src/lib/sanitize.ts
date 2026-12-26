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

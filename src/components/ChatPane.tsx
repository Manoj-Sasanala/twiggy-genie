"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Send,
  Mic,
  MicOff,
  Volume2,
  VolumeX,
  Sparkles,
  RotateCcw,
  Loader2,
  Flame,
  Plus,
} from "lucide-react";
import {
  ToolTraceCard,
  type ToolTraceItem,
} from "@/components/ToolTraceCard";
import {
  OrderPreviewCard,
  type OrderPreviewData,
} from "@/components/OrderPreviewCard";
import {
  LiveOrderTracker,
  type TrackedOrder,
} from "@/components/LiveOrderTracker";

interface PersistedToolCall {
  id?: string;
  toolName?: string;
  tool?: string;
  args?: unknown;
  result?: unknown;
  isError?: boolean;
  guardrailBlocked?: boolean;
  guardrailCode?: string;
  latencyMs?: number;
  summary?: string;
}

export interface ChatMessageItem {
  id: string;
  role: "user" | "assistant";
  content: string;
  traces?: ToolTraceItem[];
  preview?: OrderPreviewData;
  previewConfirmed?: boolean;
  previewSuperseded?: boolean;
  placedOrder?: TrackedOrder;
  error?: string;
  latencyMs?: number;
  streaming?: boolean;
}

interface SpeechRecognitionAlternativeLike {
  transcript: string;
}

interface SpeechRecognitionResultLike {
  0: SpeechRecognitionAlternativeLike;
  isFinal: boolean;
}

interface SpeechRecognitionEventLike {
  results: ArrayLike<SpeechRecognitionResultLike>;
}

interface SpeechRecognitionLike {
  lang: string;
  interimResults: boolean;
  continuous: boolean;
  onresult: ((e: SpeechRecognitionEventLike) => void) | null;
  onerror: (() => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
}

interface ChatPaneProps {
  userCity?: string;
  userDiet?: string;
  usualOrder?: {
    restaurantName?: string;
    topDishName?: string;
  } | null;
  onCartDirty: () => Promise<void>;
  onOrderPlaced: (order: TrackedOrder) => void;
  externalPrompt?: { text: string; nonce: number } | null;
  externalPreview?: { data: OrderPreviewData; nonce: number } | null;
  cartClearedNonce?: number;
}

function getIstGreeting(): { heading: string; slotLabel: string; emoji: string } {
  const istHour = Number(
    new Intl.DateTimeFormat("en-IN", {
      timeZone: "Asia/Kolkata",
      hour: "numeric",
      hour12: false,
    }).format(new Date())
  );

  if (istHour >= 5 && istHour < 11) {
    return { heading: "Good morning! Breakfast craving?", slotLabel: "IST Breakfast", emoji: "☀️" };
  }
  if (istHour >= 11 && istHour < 15) {
    return { heading: "Lunch time — what sounds good?", slotLabel: "IST Lunch", emoji: "🍱" };
  }
  if (istHour >= 15 && istHour < 19) {
    return { heading: "Chai & evening snacks sorted?", slotLabel: "IST Snacks", emoji: "☕" };
  }
  if (istHour >= 19 && istHour < 23) {
    return { heading: "Dinner ready in minutes", slotLabel: "IST Dinner", emoji: "🍛" };
  }
  return { heading: "Late-night hunger pangs?", slotLabel: "IST Late Night", emoji: "🌙" };
}

function mapPersistedTraces(raw?: unknown): ToolTraceItem[] {
  if (!Array.isArray(raw)) return [];
  return raw.map((item, idx) => {
    const tc = (item ?? {}) as PersistedToolCall;
    const tool = tc.toolName ?? tc.tool ?? "tool";
    const blocked = Boolean(tc.guardrailBlocked);
    return {
      id: tc.id ?? `trace-${idx}`,
      tool,
      status: blocked ? "blocked" : tc.isError ? "error" : "ok",
      latencyMs: tc.latencyMs,
      summary: tc.summary,
      args: tc.args,
      result: tc.result,
      errorCode: tc.guardrailCode,
    };
  });
}

function extractPreviewFromTraces(traces?: ToolTraceItem[]): OrderPreviewData | undefined {
  if (!traces) return undefined;
  for (let i = traces.length - 1; i >= 0; i--) {
    const t = traces[i];
    if (
      t.tool === "preview_order" &&
      t.status === "ok" &&
      t.result &&
      typeof t.result === "object"
    ) {
      return t.result as OrderPreviewData;
    }
  }
  return undefined;
}

function extractOrderFromTraces(traces?: ToolTraceItem[]): TrackedOrder | undefined {
  if (!traces) return undefined;
  for (let i = traces.length - 1; i >= 0; i--) {
    const t = traces[i];
    if (
      t.tool === "place_order" &&
      t.status === "ok" &&
      t.result &&
      typeof t.result === "object"
    ) {
      const r = t.result as Record<string, unknown>;
      const id = (r.order_id ?? r.id) as string | undefined;
      if (id) {
        return { ...(r as unknown as TrackedOrder), id, status: String(r.status ?? "PLACED") };
      }
    }
  }
  return undefined;
}

function renderSafeInlineMarkdown(raw: string) {
  const spaced = raw.replace(/([a-z0-9])\.([A-Z])/g, "$1. $2");
  const parts = spaced.split(/(\*\*[^*\n]+\*\*|`[^`\n]+`)/g);
  return parts.map((part, idx) => {
    if (part.startsWith("**") && part.endsWith("**") && part.length > 4) {
      return (
        <strong key={idx} className="font-semibold text-[#1C1917]">
          {part.slice(2, -2)}
        </strong>
      );
    }
    if (part.startsWith("`") && part.endsWith("`") && part.length > 2) {
      return (
        <code
          key={idx}
          className="rounded bg-[#EFEAE2] px-1 py-0.5 font-mono text-[12px] text-[#1C1917]"
        >
          {part.slice(1, -1)}
        </code>
      );
    }
    return part;
  });
}

export function ChatPane({
  userCity,
  userDiet,
  usualOrder,
  onCartDirty,
  onOrderPlaced,
  externalPrompt,
  externalPreview,
  cartClearedNonce = 0,
}: ChatPaneProps) {
  const [threadId, setThreadId] = useState<string | null>(null);
  const [messages, setMessages] = useState<ChatMessageItem[]>([]);
  const [input, setInput] = useState("");
  const [sending, setSending] = useState(false);
  const [loadingHistory, setLoadingHistory] = useState(true);
  const [authRequired, setAuthRequired] = useState(false);

  // Voice ordering (Bonus B)
  const [speechSupported, setSpeechSupported] = useState(false);
  const [ttsSupported, setTtsSupported] = useState(false);
  const [listening, setListening] = useState(false);
  const [autoSpeak, setAutoSpeak] = useState(false);
  const recognitionRef = useRef<SpeechRecognitionLike | null>(null);

  const bottomRef = useRef<HTMLDivElement | null>(null);
  const lastExternalNonceRef = useRef<number | null>(null);
  const lastPreviewNonceRef = useRef<number | null>(null);
  const lastCartClearedNonceRef = useRef<number>(cartClearedNonce);

  const [greeting, setGreeting] = useState<{
    heading: string;
    slotLabel: string;
    emoji: string;
  }>({ heading: "What sounds good today?", slotLabel: "IST", emoji: "✨" });

  useEffect(() => {
    setGreeting(getIstGreeting());
  }, []);

  useEffect(() => {
    if (typeof window === "undefined") return;
    const win = window as unknown as {
      SpeechRecognition?: new () => SpeechRecognitionLike;
      webkitSpeechRecognition?: new () => SpeechRecognitionLike;
    };
    setSpeechSupported(Boolean(win.SpeechRecognition || win.webkitSpeechRecognition));
    setTtsSupported("speechSynthesis" in window);
  }, []);

  // Load latest thread history
  useEffect(() => {
    let active = true;
    fetch("/api/chat/threads", { credentials: "include" })
      .then(async (res) => {
        if (res.status === 401) {
          if (active) {
            setAuthRequired(true);
            setLoadingHistory(false);
          }
          return;
        }
        if (!res.ok) {
          if (active) setLoadingHistory(false);
          return;
        }
        const data = await res.json();
        if (!active) return;
        setThreadId(data?.activeThreadId ?? null);
        const rawMsgs = Array.isArray(data?.messages) ? data.messages : [];
        const hydrated: ChatMessageItem[] = rawMsgs.map(
          (m: Record<string, unknown>, idx: number) => {
            const traces = mapPersistedTraces(m.toolCalls ?? m.tool_calls);
            return {
              id: String(m.id ?? `hist-${idx}`),
              role: m.role === "user" ? "user" : "assistant",
              content: String(m.content ?? ""),
              traces: traces.length > 0 ? traces : undefined,
              preview: extractPreviewFromTraces(traces),
              placedOrder: extractOrderFromTraces(traces),
            };
          }
        );
        setMessages(hydrated);
        setLoadingHistory(false);
      })
      .catch(() => {
        if (active) setLoadingHistory(false);
      });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages]);

  const pickVoice = useCallback((): SpeechSynthesisVoice | null => {
    if (typeof window === "undefined" || !("speechSynthesis" in window)) {
      return null;
    }
    const voices = window.speechSynthesis.getVoices();
    return (
      voices.find((v) => v.lang.toLowerCase() === "en-in") ??
      voices.find((v) => v.lang.toLowerCase().startsWith("en-")) ??
      voices[0] ??
      null
    );
  }, []);

  const speakRaw = useCallback(
    (text: string) => {
      if (!ttsSupported || typeof window === "undefined") return;
      try {
        window.speechSynthesis.cancel();
        window.speechSynthesis.resume();
        const clean = text.replace(/[*_`#>\-]/g, " ").replace(/\s+/g, " ").trim().slice(0, 320);
        if (!clean) return;
        const utter = new SpeechSynthesisUtterance(clean);
        const voice = pickVoice();
        if (voice) {
          utter.voice = voice;
          utter.lang = voice.lang;
        } else {
          utter.lang = "en-IN";
        }
        utter.rate = 1.04;
        window.speechSynthesis.speak(utter);
      } catch {
        // graceful no-op
      }
    },
    [ttsSupported, pickVoice]
  );

  const speakText = useCallback(
    (text: string) => {
      if (!autoSpeak) return;
      speakRaw(text);
    },
    [autoSpeak, speakRaw]
  );

  const sendMessage = useCallback(
    async (
      rawText: string,
      confirmAction?: { confirmationId: string; highValueAck?: boolean }
    ) => {
      const message = rawText.trim();
      if (!message || sending) return;

      setSending(true);
      setInput("");

      const userMsgId = `u-${Date.now()}`;
      const assistantMsgId = `a-${Date.now() + 1}`;

      setMessages((prev) => [
        ...prev,
        { id: userMsgId, role: "user", content: message },
        {
          id: assistantMsgId,
          role: "assistant",
          content: "",
          traces: [],
          streaming: true,
        },
      ]);

      try {
        const res = await fetch("/api/chat", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          credentials: "include",
          body: JSON.stringify({
            ...(threadId ? { threadId } : {}),
            message,
            ...(confirmAction ? { confirmAction } : {}),
          }),
        });

        if (res.status === 401) {
          setAuthRequired(true);
          setMessages((prev) =>
            prev.map((m) =>
              m.id === assistantMsgId
                ? {
                    ...m,
                    streaming: false,
                    error: "Please sign in to chat with Twiggy Genie.",
                  }
                : m
            )
          );
          return;
        }

        if (!res.ok || !res.body) {
          const errData = await res.json().catch(() => null);
          setMessages((prev) =>
            prev.map((m) =>
              m.id === assistantMsgId
                ? {
                    ...m,
                    streaming: false,
                    error:
                      errData?.error?.message ??
                      "Genie could not process your request right now.",
                  }
                : m
            )
          );
          return;
        }

        const reader = res.body.getReader();
        const decoder = new TextDecoder();
        let buffer = "";
        let finalText = "";

        while (true) {
          const { value, done } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });
          const frames = buffer.split("\n\n");
          buffer = frames.pop() ?? "";

          for (const frame of frames) {
            const line = frame
              .split("\n")
              .find((l) => l.startsWith("data:"));
            if (!line) continue;
            const jsonStr = line.slice(5).trim();
            if (!jsonStr) continue;

            let evt: Record<string, unknown>;
            try {
              evt = JSON.parse(jsonStr) as Record<string, unknown>;
            } catch {
              continue;
            }

            const type = evt.type as string;

            if (type === "thread" && typeof evt.threadId === "string") {
              setThreadId(evt.threadId);
            } else if (type === "text" && typeof evt.delta === "string") {
              finalText += evt.delta;
              const delta = evt.delta;
              setMessages((prev) =>
                prev.map((m) =>
                  m.id === assistantMsgId
                    ? { ...m, content: m.content + delta }
                    : m
                )
              );
            } else if (type === "tool_start") {
              const id = String(evt.id ?? `t-${Date.now()}`);
              const tool = String(evt.toolName ?? evt.tool ?? "tool");
              setMessages((prev) =>
                prev.map((m) =>
                  m.id === assistantMsgId
                    ? {
                        ...m,
                        traces: [
                          ...(m.traces ?? []),
                          { id, tool, status: "running", args: evt.args },
                        ],
                      }
                    : m
                )
              );
            } else if (type === "tool_result") {
              const id = String(evt.id ?? "");
              const tool = String(evt.toolName ?? evt.tool ?? "tool");
              const blocked = Boolean(evt.guardrailBlocked);
              const isErr = Boolean(evt.isError);
              const nextTrace: ToolTraceItem = {
                id,
                tool,
                status: blocked ? "blocked" : isErr ? "error" : "ok",
                args: evt.args,
                result: evt.result,
                errorCode:
                  typeof evt.guardrailCode === "string"
                    ? evt.guardrailCode
                    : undefined,
                latencyMs:
                  typeof evt.latencyMs === "number"
                    ? evt.latencyMs
                    : undefined,
                summary:
                  typeof evt.summary === "string" ? evt.summary : undefined,
              };
              setMessages((prev) =>
                prev.map((m) => {
                  if (m.id !== assistantMsgId) return m;
                  const existing = m.traces ?? [];
                  const idx = existing.findIndex((t) => t.id === id);
                  const updated =
                    idx >= 0
                      ? existing.map((t, i) => (i === idx ? nextTrace : t))
                      : [...existing, nextTrace];
                  return { ...m, traces: updated };
                })
              );

              if (
                tool === "add_to_cart" ||
                tool === "update_cart_item" ||
                tool === "place_order"
              ) {
                void onCartDirty();
              }
            } else if (type === "preview" && evt.data && typeof evt.data === "object") {
              const previewData = evt.data as OrderPreviewData;
              setMessages((prev) =>
                prev.map((m) =>
                  m.id === assistantMsgId ? { ...m, preview: previewData } : m
                )
              );
            } else if (
              type === "order_placed" &&
              evt.data &&
              typeof evt.data === "object"
            ) {
              const raw = evt.data as Record<string, unknown>;
              const orderId = String(raw.order_id ?? raw.id ?? "");
              if (orderId) {
                const placed: TrackedOrder = {
                  ...(raw as unknown as TrackedOrder),
                  id: orderId,
                  status: String(raw.status ?? "PLACED"),
                };
                setMessages((prev) =>
                  prev.map((m) => {
                    if (m.id === assistantMsgId) {
                      return { ...m, placedOrder: placed };
                    }
                    if (
                      confirmAction &&
                      (m.preview?.confirmation_id === confirmAction.confirmationId ||
                        m.preview?.confirmationId === confirmAction.confirmationId)
                    ) {
                      return { ...m, previewConfirmed: true };
                    }
                    return m;
                  })
                );
                onOrderPlaced(placed);
                void onCartDirty();
              }
            } else if (type === "done") {
              const doneText =
                typeof evt.text === "string" && evt.text.length > 0
                  ? evt.text
                  : finalText;
              const traces = Array.isArray(evt.toolCalls)
                ? mapPersistedTraces(evt.toolCalls)
                : undefined;
              setMessages((prev) =>
                prev.map((m) =>
                  m.id === assistantMsgId
                    ? {
                        ...m,
                        content: doneText || m.content,
                        traces: traces && traces.length > 0 ? traces : m.traces,
                        latencyMs:
                          typeof evt.latencyMs === "number"
                            ? evt.latencyMs
                            : undefined,
                        streaming: false,
                      }
                    : m
                )
              );
              if (doneText) speakText(doneText);
              void onCartDirty();
            } else if (type === "error") {
              setMessages((prev) =>
                prev.map((m) =>
                  m.id === assistantMsgId
                    ? {
                        ...m,
                        streaming: false,
                        error:
                          typeof evt.message === "string"
                            ? evt.message
                            : "Something went wrong.",
                      }
                    : m
                )
              );
            }
          }
        }

        // Ensure streaming flag cleared
        setMessages((prev) =>
          prev.map((m) =>
            m.id === assistantMsgId ? { ...m, streaming: false } : m
          )
        );
      } catch {
        setMessages((prev) =>
          prev.map((m) =>
            m.id === assistantMsgId
              ? {
                  ...m,
                  streaming: false,
                  error: "Connection interrupted. Please try again.",
                }
              : m
          )
        );
      } finally {
        setSending(false);
      }
    },
    [sending, threadId, onCartDirty, onOrderPlaced, speakText]
  );

  // Triggered when CartPanel or quick CTA sends a prompt
  useEffect(() => {
    if (!externalPrompt || externalPrompt.nonce === lastExternalNonceRef.current) {
      return;
    }
    lastExternalNonceRef.current = externalPrompt.nonce;
    void sendMessage(externalPrompt.text);
  }, [externalPrompt, sendMessage]);

  // Triggered when CartPanel clicks "Preview Order"
  useEffect(() => {
    if (!externalPreview || externalPreview.nonce === lastPreviewNonceRef.current) {
      return;
    }
    lastPreviewNonceRef.current = externalPreview.nonce;
    setMessages((prev) => [
      ...prev,
      {
        id: `preview-${Date.now()}`,
        role: "assistant",
        content:
          "Here is your live order preview. Review the breakdown and confirm when you are ready to place it.",
        preview: externalPreview.data,
      },
    ]);
  }, [externalPreview]);

  // Triggered when CartPanel clears the cart or deletes the last item
  useEffect(() => {
    if (cartClearedNonce === lastCartClearedNonceRef.current) return;
    lastCartClearedNonceRef.current = cartClearedNonce;
    setMessages((prev) =>
      prev.map((m) =>
        m.preview && !m.previewConfirmed
          ? { ...m, previewSuperseded: true }
          : m
      )
    );
  }, [cartClearedNonce]);

  function toggleVoiceInput() {
    if (!speechSupported || typeof window === "undefined") return;
    if (listening && recognitionRef.current) {
      recognitionRef.current.stop();
      setListening(false);
      return;
    }

    const win = window as unknown as {
      SpeechRecognition?: new () => SpeechRecognitionLike;
      webkitSpeechRecognition?: new () => SpeechRecognitionLike;
    };
    const Ctor = win.SpeechRecognition || win.webkitSpeechRecognition;
    if (!Ctor) return;

    const recognition = new Ctor();
    recognition.lang = "en-IN";
    recognition.interimResults = true;
    recognition.continuous = false;

    recognition.onresult = (event) => {
      let transcript = "";
      for (let i = 0; i < event.results.length; i++) {
        transcript += event.results[i][0].transcript;
      }
      setInput(transcript);
    };
    recognition.onerror = () => {
      setListening(false);
    };
    recognition.onend = () => {
      setListening(false);
    };

    recognitionRef.current = recognition;
    setListening(true);
    recognition.start();
  }

  function handleConfirmPreview(payload: {
    confirmationId: string;
    highValueAck: boolean;
    total: number;
  }) {
    const label = payload.highValueAck
      ? `Yes, confirm and place this high-value order above ₹2,000 (₹${payload.total}).`
      : `Confirm and place my order (₹${payload.total}).`;
    void sendMessage(label, {
      confirmationId: payload.confirmationId,
      highValueAck: payload.highValueAck,
    });
  }

  const starterChips = useMemo(() => {
    const chips: Array<{ label: string; prompt: string }> = [
      {
        label: "Bhai, teekha veg under ₹300",
        prompt: "Bhai, teekha veg dish under ₹300 chahiye that arrives in 30 mins",
      },
      {
        label: "Top rated Biryani nearby",
        prompt: `Show top-rated Biryani restaurants in ${userCity ?? "Bengaluru"}`,
      },
      {
        label: "Something nice tonight",
        prompt: "Suggest something nice for dinner",
      },
    ];
    if (userDiet === "jain") {
      chips[0] = {
        label: "Pure Jain spicy meal under ₹350",
        prompt: "Find a Jain-friendly dish under ₹350 with quick delivery",
      };
    }
    return chips;
  }, [userCity, userDiet]);

  return (
    <section className="flex h-[calc(100vh-5.5rem)] min-h-[540px] flex-col overflow-hidden rounded-2xl border border-[#E8E2D9] bg-white shadow-[0_2px_12px_rgba(28,25,23,0.04)]">
      {/* Header */}
      <div className="flex items-center justify-between gap-3 border-b border-[#E8E2D9] bg-[#FAF8F5] px-4 py-3">
        <div className="flex items-center gap-2.5 min-w-0">
          <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-[#E8531E] text-white shadow-sm">
            <Flame className="h-4.5 w-4.5" />
          </span>
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <h2 className="truncate text-sm font-bold text-[#1C1917]">
                {greeting.emoji} {greeting.heading}
              </h2>
              <span className="hidden sm:inline-flex shrink-0 rounded-full border border-[#E8E2D9] bg-white px-2 py-0.5 font-mono text-[10px] font-medium text-[#6B635B]">
                {greeting.slotLabel}
              </span>
            </div>
            <p className="text-[11px] text-[#6B635B]">
              Connected to <code className="font-mono text-[#1C1917]">/mcp</code> · Code-enforced guardrails active
            </p>
          </div>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          {ttsSupported && (
            <button
              type="button"
              onClick={() => {
                setAutoSpeak((prev) => {
                  const next = !prev;
                  if (next) {
                    speakRaw("Voice enabled");
                  } else if (typeof window !== "undefined" && "speechSynthesis" in window) {
                    window.speechSynthesis.cancel();
                  }
                  return next;
                });
              }}
              title={
                autoSpeak
                  ? "Auto-speak Genie replies: ON"
                  : "Auto-speak Genie replies: OFF"
              }
              aria-pressed={autoSpeak}
              className={`flex h-8 items-center gap-1 rounded-lg border px-2.5 text-[11px] font-semibold transition-colors cursor-pointer ${
                autoSpeak
                  ? "border-[#E8531E]/40 bg-[#FFF1EB] text-[#E8531E]"
                  : "border-[#E8E2D9] bg-white text-[#6B635B] hover:text-[#1C1917]"
              }`}
            >
              {autoSpeak ? (
                <Volume2 className="h-3.5 w-3.5" />
              ) : (
                <VolumeX className="h-3.5 w-3.5" />
              )}
              <span className="hidden sm:inline">Voice</span>
            </button>
          )}
          <button
            type="button"
            onClick={() => {
              setThreadId(null);
              setMessages([]);
            }}
            title="Start a new chat thread"
            className="flex h-8 items-center gap-1 rounded-lg border border-[#E8E2D9] bg-white px-2.5 text-[11px] font-semibold text-[#6B635B] hover:border-[#D3C9BC] hover:text-[#1C1917] transition-colors cursor-pointer"
          >
            <Plus className="h-3.5 w-3.5" />
            <span className="hidden sm:inline">New</span>
          </button>
        </div>
      </div>

      {/* Messages */}
      <div className="twiggy-scroll flex-1 overflow-y-auto px-4 py-4 space-y-4">
        {loadingHistory ? (
          <div className="flex h-full items-center justify-center">
            <div className="flex items-center gap-2 text-xs font-medium text-[#6B635B]">
              <Loader2 className="h-4 w-4 animate-spin text-[#E8531E]" />
              Loading your Genie conversation…
            </div>
          </div>
        ) : authRequired ? (
          <div className="flex h-full flex-col items-center justify-center text-center px-4">
            <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-[#FFF1EB] text-[#E8531E]">
              <Flame className="h-6 w-6" />
            </div>
            <h3 className="mt-4 text-lg font-extrabold text-[#1C1917]">
              Sign in to order with Twiggy Genie
            </h3>
            <p className="mt-1.5 max-w-sm text-sm text-[#6B635B]">
              Your diet, allergen shield, cart, and personal MCP token are securely isolated to your account.
            </p>
            <a
              href="/auth"
              className="mt-5 inline-flex items-center gap-2 rounded-xl bg-[#E8531E] px-5 py-2.5 text-sm font-bold text-white shadow-sm hover:bg-[#CF4617] transition-colors"
            >
              Sign in / Create Account
            </a>
          </div>
        ) : messages.length === 0 ? (
          <div className="flex h-full flex-col items-center justify-center text-center px-2">
            <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-[#FFF1EB] text-[#E8531E]">
              <Sparkles className="h-6 w-6" />
            </div>
            <h3 className="mt-3 text-base font-extrabold text-[#1C1917]">
              Tell me what you&apos;re craving
            </h3>
            <p className="mt-1 max-w-md text-xs leading-relaxed text-[#6B635B]">
              Ask in English or Hinglish. I&apos;ll search open kitchens, block allergens and diet mismatches in code, preview totals, and wait for your confirmation before placing any order.
            </p>

            {/* Starter Chips */}
            <div className="mt-5 flex max-w-lg flex-wrap justify-center gap-2">
              {usualOrder?.topDishName && (
                <button
                  type="button"
                  onClick={() =>
                    void sendMessage(
                      `Reorder my usual: ${usualOrder.topDishName}${
                        usualOrder.restaurantName
                          ? ` from ${usualOrder.restaurantName}`
                          : ""
                      }`
                    )
                  }
                  className="inline-flex items-center gap-1.5 rounded-full border border-[#E8531E]/40 bg-[#FFF1EB] px-3.5 py-2 text-xs font-semibold text-[#E8531E] hover:bg-[#FFE4D8] transition-colors cursor-pointer"
                >
                  <RotateCcw className="h-3.5 w-3.5" />
                  Your usual: {usualOrder.topDishName}
                </button>
              )}
              {starterChips.map((chip) => (
                <button
                  key={chip.label}
                  type="button"
                  onClick={() => void sendMessage(chip.prompt)}
                  className="rounded-full border border-[#E8E2D9] bg-[#FAF8F5] px-3.5 py-2 text-xs font-medium text-[#1C1917] hover:border-[#E8531E]/40 hover:bg-[#FFF1EB] hover:text-[#E8531E] transition-colors cursor-pointer"
                >
                  {chip.label}
                </button>
              ))}
            </div>
          </div>
        ) : (
          (() => {
            let latestPreviewIdx = -1;
            let latestOrderIdx = -1;
            messages.forEach((m, i) => {
              if (m.preview) latestPreviewIdx = i;
              if (m.placedOrder || m.previewConfirmed) latestOrderIdx = i;
            });
            return messages.map((msg, msgIdx) => {
              if (msg.role === "user") {
                return (
                  <div key={msg.id} className="flex justify-end animate-slide-up">
                    <div className="max-w-[82%] rounded-2xl rounded-br-sm bg-[#1C1917] px-4 py-2.5 text-sm leading-relaxed text-white shadow-sm">
                      {msg.content}
                    </div>
                  </div>
                );
              }

              const isSuperseded =
                Boolean(msg.preview) &&
                !msg.previewConfirmed &&
                (Boolean(msg.previewSuperseded) ||
                  msgIdx < latestPreviewIdx ||
                  msgIdx < latestOrderIdx);

              return (
                <div
                  key={msg.id}
                  className="flex justify-start animate-slide-up"
                >
                  <div className="w-full max-w-[92%]">
                    <div className="mb-1 flex items-center gap-1.5 text-[11px] font-semibold text-[#6B635B]">
                      <span className="flex h-4 w-4 items-center justify-center rounded-full bg-[#E8531E] text-white">
                        <Flame className="h-2.5 w-2.5" />
                      </span>
                      Genie
                      {msg.latencyMs !== undefined && (
                        <span className="font-mono text-[10px] font-normal tabular-nums text-[#9A9086]">
                          · {(msg.latencyMs / 1000).toFixed(1)}s
                        </span>
                      )}
                      {ttsSupported && msg.content && !msg.streaming && (
                        <button
                          type="button"
                          onClick={() => speakRaw(msg.content)}
                          title="Listen to this reply"
                          className="ml-1 inline-flex h-5 w-5 items-center justify-center rounded-md text-[#9A9086] hover:bg-[#FFF1EB] hover:text-[#E8531E] cursor-pointer"
                          aria-label="Read reply aloud"
                        >
                          <Volume2 className="h-3 w-3" />
                        </button>
                      )}
                    </div>

                    {msg.traces && msg.traces.length > 0 && (
                      <ToolTraceCard traces={msg.traces} />
                    )}

                    {(msg.content || msg.streaming) && (
                      <div className="rounded-2xl rounded-tl-sm border border-[#E8E2D9] bg-[#FAF8F5] px-4 py-3 text-sm leading-relaxed text-[#1C1917] whitespace-pre-wrap">
                        {msg.content ? (
                          renderSafeInlineMarkdown(msg.content)
                        ) : (
                          <span className="inline-flex items-center gap-1 py-1">
                            <span className="typing-dot h-1.5 w-1.5 rounded-full bg-[#E8531E]" />
                            <span className="typing-dot h-1.5 w-1.5 rounded-full bg-[#E8531E]" />
                            <span className="typing-dot h-1.5 w-1.5 rounded-full bg-[#E8531E]" />
                          </span>
                        )}
                      </div>
                    )}

                    {msg.error && (
                      <div className="mt-2 rounded-xl border border-[#FECACA] bg-[#FEF2F2] px-3.5 py-2.5 text-xs font-medium text-[#B91C1C]">
                        {msg.error}
                      </div>
                    )}

                    {msg.preview && (
                      <OrderPreviewCard
                        preview={msg.preview}
                        confirmed={Boolean(msg.previewConfirmed)}
                        superseded={isSuperseded}
                        loading={sending}
                        onConfirm={handleConfirmPreview}
                      />
                    )}

                    {msg.placedOrder && (
                      <div className="mt-2">
                        <LiveOrderTracker
                          orderId={msg.placedOrder.id}
                          initialOrder={msg.placedOrder}
                        />
                      </div>
                    )}
                  </div>
                </div>
              );
            });
          })()
        )}
        <div ref={bottomRef} />
      </div>

      {/* Composer */}
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void sendMessage(input);
        }}
        className="border-t border-[#E8E2D9] bg-[#FAF8F5]/80 p-3"
      >
        <div className="flex items-end gap-2 rounded-2xl border border-[#E8E2D9] bg-white p-1.5 shadow-[0_1px_3px_rgba(28,25,23,0.04)] focus-within:border-[#E8531E] focus-within:ring-2 focus-within:ring-[#E8531E]/15">
          {speechSupported ? (
            <button
              type="button"
              onClick={toggleVoiceInput}
              disabled={sending || authRequired}
              title={listening ? "Stop listening" : "Voice order (Web Speech)"}
              className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-xl transition-colors cursor-pointer disabled:opacity-40 ${
                listening
                  ? "bg-[#B91C1C] text-white animate-pulse"
                  : "text-[#6B635B] hover:bg-[#FFF1EB] hover:text-[#E8531E]"
              }`}
              aria-label="Voice input"
            >
              {listening ? (
                <MicOff className="h-4 w-4" />
              ) : (
                <Mic className="h-4 w-4" />
              )}
            </button>
          ) : (
            <button
              type="button"
              disabled
              title="Voice input not supported in this browser"
              className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl text-[#BFB4A5] cursor-not-allowed"
              aria-label="Voice input unavailable"
            >
              <MicOff className="h-4 w-4" />
            </button>
          )}

          <textarea
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey) {
                e.preventDefault();
                void sendMessage(input);
              }
            }}
            rows={1}
            disabled={sending || authRequired}
            placeholder={
              listening
                ? "Listening… speak your order"
                : "Ask Genie (English or Hinglish)…"
            }
            className="max-h-28 min-h-[36px] flex-1 resize-none bg-transparent py-2 text-sm text-[#1C1917] placeholder:text-[#9A9086] focus:outline-none disabled:opacity-50"
          />

          <button
            type="submit"
            disabled={sending || authRequired || !input.trim()}
            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-[#E8531E] text-white transition-colors hover:bg-[#CF4617] disabled:bg-[#E8E2D9] disabled:text-[#9A9086] cursor-pointer"
            aria-label="Send message"
          >
            {sending ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : (
              <Send className="h-4 w-4" />
            )}
          </button>
        </div>
      </form>
    </section>
  );
}

"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  UserCircle2,
  ShieldCheck,
  KeyRound,
  Copy,
  Check,
  Terminal,
  Sparkles,
  Loader2,
  Save,
  AlertTriangle,
  Trash2,
  LogOut,
  Shield,
} from "lucide-react";
import { ALLERGENS, CITIES, DIETS, type City, type Diet } from "@/lib/types";

interface ActiveTokenItem {
  id: string;
  label?: string;
  scope?: string;
  prefix?: string;
  maskedPrefix?: string;
  lastUsedAt?: string | null;
  expiresAt?: string | null;
  createdAt?: string | null;
  revokedAt?: string | null;
}

interface UserProfile {
  id?: string;
  email?: string;
  name: string;
  city: City;
  address: string;
  diet: Diet;
  allergens: string[];
  defaultBudget: number;
}

function formatAllergen(a: string): string {
  return a.replace(/_/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());
}

export default function ProfilePage() {
  const router = useRouter();
  const [profile, setProfile] = useState<UserProfile | null>(null);
  const [loading, setLoading] = useState(true);
  const [unauthorized, setUnauthorized] = useState(false);

  const [saving, setSaving] = useState(false);
  const [saveMessage, setSaveMessage] = useState<string | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);

  // MCP token setup
  const [minting, setMinting] = useState(false);
  const [tokenLabel, setTokenLabel] = useState("");
  const [mcpToken, setMcpToken] = useState<string | null>(null);
  const [mcpTokenId, setMcpTokenId] = useState<string | null>(null);
  const [tokenError, setTokenError] = useState<string | null>(null);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [origin, setOrigin] = useState("http://localhost:3000");

  // Active sessions & MCP tokens manager
  const [tokens, setTokens] = useState<ActiveTokenItem[]>([]);
  const [tokensLoading, setTokensLoading] = useState(true);
  const [revokingId, setRevokingId] = useState<string | null>(null);
  const [signingOutAll, setSigningOutAll] = useState(false);

  const loadTokens = useCallback(async () => {
    setTokensLoading(true);
    try {
      const res = await fetch("/api/profile/tokens", { credentials: "include" });
      if (res.ok) {
        const data = await res.json();
        const list = (data?.tokens ?? data ?? []) as ActiveTokenItem[];
        setTokens(Array.isArray(list) ? list : []);
      }
    } catch {
      // ignore
    } finally {
      setTokensLoading(false);
    }
  }, []);

  useEffect(() => {
    if (typeof window !== "undefined") {
      setOrigin(window.location.origin);
    }

    fetch("/api/profile", { credentials: "include" })
      .then(async (res) => {
        if (res.status === 401) {
          setUnauthorized(true);
          setLoading(false);
          return;
        }
        const data = await res.json();
        const u = (data?.profile ?? data?.user ?? data) as Partial<UserProfile>;
        setProfile({
          id: u.id,
          email: u.email,
          name: u.name ?? "",
          city: (CITIES.includes(u.city as City)
            ? u.city
            : "Bengaluru") as City,
          address: u.address ?? "",
          diet: (DIETS.includes(u.diet as Diet) ? u.diet : "veg") as Diet,
          allergens: Array.isArray(u.allergens) ? u.allergens : [],
          defaultBudget: Number(u.defaultBudget ?? 500),
        });
        setLoading(false);
        void loadTokens();
      })
      .catch(() => {
        setLoading(false);
      });
  }, [loadTokens]);

  function toggleAllergen(a: string) {
    setProfile((prev) => {
      if (!prev) return prev;
      const next = prev.allergens.includes(a)
        ? prev.allergens.filter((x) => x !== a)
        : [...prev.allergens, a];
      return { ...prev, allergens: next };
    });
  }

  async function handleSave(e: React.FormEvent) {
    e.preventDefault();
    if (!profile) return;
    setSaving(true);
    setSaveMessage(null);
    setSaveError(null);
    try {
      const res = await fetch("/api/profile", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({
          name: profile.name.trim(),
          city: profile.city,
          address: profile.address.trim(),
          diet: profile.diet,
          allergens: profile.allergens,
          defaultBudget: Math.max(50, Number(profile.defaultBudget) || 500),
        }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok) {
        setSaveError(data?.error?.message ?? "Failed to update profile.");
      } else {
        setSaveMessage(
          "Profile saved. Pending order previews have been invalidated for safety."
        );
      }
    } catch {
      setSaveError("Network error while saving profile.");
    } finally {
      setSaving(false);
    }
  }

  async function handleMintToken() {
    setMinting(true);
    setTokenError(null);
    try {
      const res = await fetch("/api/profile/token", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({
          label: tokenLabel.trim() || "External MCP Client",
        }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok) {
        setTokenError(
          data?.error?.message ?? "Could not generate MCP token."
        );
      } else if (data?.token) {
        setMcpToken(String(data.token));
        setMcpTokenId(data.tokenId ? String(data.tokenId) : null);
        void loadTokens();
      }
    } catch {
      setTokenError("Network error while generating token.");
    } finally {
      setMinting(false);
    }
  }

  async function handleRevokeToken(tokenId: string) {
    setRevokingId(tokenId);
    setTokenError(null);
    try {
      const res = await fetch("/api/profile/tokens", {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({ tokenId }),
      });
      if (!res.ok) {
        const data = await res.json().catch(() => null);
        setTokenError(data?.error?.message ?? "Failed to revoke token.");
      } else {
        setTokens((prev) => prev.filter((t) => t.id !== tokenId));
        if (mcpTokenId && tokenId === mcpTokenId) {
          setMcpToken(null);
          setMcpTokenId(null);
        }
      }
    } catch {
      setTokenError("Network error while revoking token.");
    } finally {
      setRevokingId(null);
    }
  }

  async function handleSignOutAll() {
    setSigningOutAll(true);
    try {
      await fetch("/api/auth/logout-all", {
        method: "POST",
        credentials: "include",
      });
      router.push("/auth");
      router.refresh();
    } catch {
      setTokenError("Network error while signing out all devices.");
      setSigningOutAll(false);
    }
  }

  function copyValue(key: string, text: string) {
    void navigator.clipboard.writeText(text);
    setCopiedKey(key);
    setTimeout(() => setCopiedKey(null), 1800);
  }

  const mcpUrl = `${origin}/mcp`;
  const displayToken = mcpToken ?? "<YOUR_MCP_TOKEN>";
  const inspectorCmd = `npx @modelcontextprotocol/inspector --cli ${mcpUrl} --transport http --header "Authorization: Bearer ${displayToken}" --method tools/list`;
  const claudeConfig = JSON.stringify(
    {
      mcpServers: {
        "twiggy-genie": {
          type: "http",
          url: mcpUrl,
          headers: {
            Authorization: `Bearer ${displayToken}`,
          },
        },
      },
    },
    null,
    2
  );

  if (loading) {
    return (
      <div className="mx-auto flex min-h-[60vh] max-w-4xl items-center justify-center px-4">
        <Loader2 className="h-6 w-6 animate-spin text-[#E8531E]" />
      </div>
    );
  }

  if (unauthorized || !profile) {
    return (
      <div className="mx-auto max-w-lg px-4 py-20 text-center">
        <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-[#FFF1EB] text-[#E8531E]">
          <UserCircle2 className="h-6 w-6" />
        </div>
        <h1 className="mt-4 text-2xl font-extrabold text-[#1C1917]">
          Sign in to manage your profile
        </h1>
        <p className="mt-2 text-sm text-[#6B635B]">
          Update your diet, allergen shield, and generate your personal MCP
          Bearer token.
        </p>
        <Link
          href="/auth"
          className="mt-6 inline-flex items-center rounded-xl bg-[#E8531E] px-5 py-2.5 text-sm font-bold text-white hover:bg-[#CF4617]"
        >
          Go to Sign In
        </Link>
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-5xl px-4 py-8 sm:px-6 space-y-6">
      <div>
        <h1 className="text-2xl font-extrabold tracking-tight text-[#1C1917]">
          Profile &amp; MCP Connection
        </h1>
        <p className="mt-1 text-sm text-[#6B635B]">
          Guardrails update instantly across Genie chat, REST API, and any
          external AI assistant connected via{" "}
          <code className="font-mono text-[#1C1917]">/mcp</code>.
        </p>
      </div>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        {/* Editable Profile Form */}
        <form
          onSubmit={handleSave}
          className="rounded-2xl border border-[#E8E2D9] bg-white p-6 shadow-[0_2px_10px_rgba(28,25,23,0.04)] space-y-5 lg:col-span-6"
        >
          <div className="flex items-center gap-2 border-b border-[#F2EDE5] pb-3">
            <ShieldCheck className="h-5 w-5 text-[#15803D]" />
            <h2 className="text-base font-bold text-[#1C1917]">
              Safety Profile &amp; Delivery
            </h2>
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div>
              <label
                htmlFor="profile-name"
                className="mb-1 block text-xs font-semibold text-[#1C1917]"
              >
                Name
              </label>
              <input
                id="profile-name"
                type="text"
                required
                value={profile.name}
                onChange={(e) =>
                  setProfile({ ...profile, name: e.target.value })
                }
                className="w-full rounded-xl border border-[#E8E2D9] bg-[#FAF8F5] px-3 py-2 text-sm text-[#1C1917] focus:border-[#E8531E] focus:bg-white focus:outline-none"
              />
            </div>
            <div>
              <label
                htmlFor="profile-city"
                className="mb-1 block text-xs font-semibold text-[#1C1917]"
              >
                City
              </label>
              <select
                id="profile-city"
                value={profile.city}
                onChange={(e) =>
                  setProfile({ ...profile, city: e.target.value as City })
                }
                className="w-full rounded-xl border border-[#E8E2D9] bg-[#FAF8F5] px-3 py-2 text-sm text-[#1C1917] focus:border-[#E8531E] focus:bg-white focus:outline-none"
              >
                {CITIES.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div>
            <label
              htmlFor="profile-address"
              className="mb-1 block text-xs font-semibold text-[#1C1917]"
            >
              Default Delivery Address
            </label>
            <input
              id="profile-address"
              type="text"
              required
              value={profile.address}
              onChange={(e) =>
                setProfile({ ...profile, address: e.target.value })
              }
              className="w-full rounded-xl border border-[#E8E2D9] bg-[#FAF8F5] px-3 py-2 text-sm text-[#1C1917] focus:border-[#E8531E] focus:bg-white focus:outline-none"
            />
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div>
              <label
                htmlFor="profile-diet"
                className="mb-1 block text-xs font-semibold text-[#1C1917]"
              >
                Diet
              </label>
              <select
                id="profile-diet"
                value={profile.diet}
                onChange={(e) =>
                  setProfile({ ...profile, diet: e.target.value as Diet })
                }
                className="w-full rounded-xl border border-[#E8E2D9] bg-[#FAF8F5] px-3 py-2 text-sm text-[#1C1917] focus:border-[#E8531E] focus:bg-white focus:outline-none"
              >
                <option value="jain">Jain</option>
                <option value="veg">Vegetarian</option>
                <option value="eggetarian">Eggetarian</option>
                <option value="nonveg">Non-Veg</option>
              </select>
            </div>
            <div>
              <label
                htmlFor="profile-budget"
                className="mb-1 block text-xs font-semibold text-[#1C1917]"
              >
                Default Budget (₹)
              </label>
              <input
                id="profile-budget"
                type="number"
                min={50}
                max={100000}
                value={profile.defaultBudget}
                onChange={(e) =>
                  setProfile({
                    ...profile,
                    defaultBudget: Number(e.target.value),
                  })
                }
                className="w-full rounded-xl border border-[#E8E2D9] bg-[#FAF8F5] px-3 py-2 font-mono text-sm text-[#1C1917] tabular-nums focus:border-[#E8531E] focus:bg-white focus:outline-none"
              />
            </div>
          </div>

          <div>
            <label className="mb-2 block text-xs font-semibold text-[#1C1917]">
              Blocked Allergens
            </label>
            <div className="flex flex-wrap gap-2">
              {ALLERGENS.map((a) => {
                const selected = profile.allergens.includes(a);
                return (
                  <button
                    key={a}
                    type="button"
                    onClick={() => toggleAllergen(a)}
                    className={`rounded-full border px-3 py-1.5 text-xs font-semibold transition-colors cursor-pointer ${
                      selected
                        ? "border-[#B91C1C] bg-[#FEF2F2] text-[#B91C1C]"
                        : "border-[#E8E2D9] bg-white text-[#6B635B] hover:border-[#D3C9BC]"
                    }`}
                  >
                    {selected ? "✕ " : ""}
                    {formatAllergen(a)}
                  </button>
                );
              })}
            </div>
          </div>

          {saveMessage && (
            <div className="rounded-xl border border-[#BBF7D0] bg-[#ECFDF5] px-3.5 py-2.5 text-xs font-medium text-[#15803D]">
              {saveMessage}
            </div>
          )}
          {saveError && (
            <div className="rounded-xl border border-[#FECACA] bg-[#FEF2F2] px-3.5 py-2.5 text-xs font-medium text-[#B91C1C]">
              {saveError}
            </div>
          )}

          <button
            type="submit"
            disabled={saving}
            className="flex w-full items-center justify-center gap-2 rounded-xl bg-[#E8531E] px-4 py-2.5 text-sm font-bold text-white hover:bg-[#CF4617] disabled:opacity-50 cursor-pointer"
          >
            {saving ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : (
              <Save className="h-4 w-4" />
            )}
            Save Safety Profile
          </button>
        </form>

        {/* Connect External AI Assistant (MCP) */}
        <section className="rounded-2xl border border-[#E8E2D9] bg-white p-6 shadow-[0_2px_10px_rgba(28,25,23,0.04)] space-y-4 lg:col-span-6">
          <div className="flex items-center gap-2 border-b border-[#F2EDE5] pb-3">
            <Sparkles className="h-5 w-5 text-[#E8531E]" />
            <h2 className="text-base font-bold text-[#1C1917]">
              Connect External AI Assistant (MCP)
            </h2>
          </div>

          <p className="text-xs leading-relaxed text-[#6B635B]">
            Generate a personal Bearer token to connect Claude Desktop, Cursor,
            or the MCP Inspector directly to your Twiggy Genie account over
            Streamable HTTP.
          </p>

          {/* Endpoint URL */}
          <div>
            <label className="mb-1 block text-[11px] font-semibold uppercase tracking-wider text-[#6B635B]">
              MCP Endpoint URL
            </label>
            <div className="flex items-center gap-2 rounded-xl border border-[#E8E2D9] bg-[#FAF8F5] px-3 py-2">
              <code className="flex-1 truncate font-mono text-xs text-[#1C1917]">
                {mcpUrl}
              </code>
              <button
                type="button"
                onClick={() => copyValue("url", mcpUrl)}
                className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border border-[#E8E2D9] bg-white text-[#6B635B] hover:text-[#E8531E] cursor-pointer"
                title="Copy MCP URL"
              >
                {copiedKey === "url" ? (
                  <Check className="h-3.5 w-3.5 text-[#15803D]" />
                ) : (
                  <Copy className="h-3.5 w-3.5" />
                )}
              </button>
            </div>
          </div>

          {/* Mint Token Button */}
          <div className="space-y-2">
            <input
              type="text"
              value={tokenLabel}
              onChange={(e) => setTokenLabel(e.target.value)}
              placeholder="Optional token label (e.g. Claude Desktop, Cursor)"
              maxLength={80}
              className="w-full rounded-xl border border-[#E8E2D9] bg-[#FAF8F5] px-3 py-2 text-xs text-[#1C1917] placeholder:text-[#9A9086] focus:border-[#E8531E] focus:bg-white focus:outline-none"
            />
            <button
              type="button"
              disabled={minting}
              onClick={handleMintToken}
              className="flex w-full items-center justify-center gap-2 rounded-xl bg-[#1C1917] px-4 py-2.5 text-sm font-bold text-white hover:bg-[#E8531E] disabled:opacity-50 transition-colors cursor-pointer"
            >
              {minting ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <KeyRound className="h-4 w-4" />
              )}
              {mcpToken ? "Regenerate MCP Bearer Token" : "Generate MCP Bearer Token"}
            </button>

            {tokenError && (
              <p className="text-xs font-medium text-[#B91C1C]">{tokenError}</p>
            )}

            {mcpToken && (
              <div className="rounded-xl border border-[#FCD34D] bg-[#FFFBEB] p-3 space-y-2">
                <div className="flex items-center gap-1.5 text-xs font-bold text-[#B45309]">
                  <AlertTriangle className="h-3.5 w-3.5" />
                  Copy now — shown only once
                </div>
                <div className="flex items-center gap-2 rounded-lg border border-[#FDE68A] bg-white px-2.5 py-2">
                  <code className="flex-1 truncate font-mono text-[11px] text-[#1C1917]">
                    {mcpToken}
                  </code>
                  <button
                    type="button"
                    onClick={() => copyValue("token", mcpToken)}
                    className="inline-flex items-center gap-1 rounded-md bg-[#E8531E] px-2 py-1 text-[10px] font-bold text-white cursor-pointer"
                  >
                    {copiedKey === "token" ? (
                      <>
                        <Check className="h-3 w-3" /> Copied
                      </>
                    ) : (
                      <>
                        <Copy className="h-3 w-3" /> Copy
                      </>
                    )}
                  </button>
                </div>
              </div>
            )}
          </div>

          {/* Inspector CLI */}
          <div>
            <div className="mb-1 flex items-center justify-between">
              <label className="flex items-center gap-1 text-[11px] font-semibold uppercase tracking-wider text-[#6B635B]">
                <Terminal className="h-3 w-3" />
                MCP Inspector CLI
              </label>
              <button
                type="button"
                onClick={() => copyValue("cli", inspectorCmd)}
                className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#E8531E] hover:underline cursor-pointer"
              >
                {copiedKey === "cli" ? "Copied!" : "Copy"}
              </button>
            </div>
            <pre className="twiggy-scroll overflow-x-auto rounded-xl bg-[#1C1917] p-3 font-mono text-[10.5px] leading-relaxed text-[#FAF8F5]">
              {inspectorCmd}
            </pre>
          </div>

          {/* Claude Desktop / Cursor JSON */}
          <div>
            <div className="mb-1 flex items-center justify-between">
              <label className="text-[11px] font-semibold uppercase tracking-wider text-[#6B635B]">
                Claude Desktop / Cursor Config
              </label>
              <button
                type="button"
                onClick={() => copyValue("json", claudeConfig)}
                className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#E8531E] hover:underline cursor-pointer"
              >
                {copiedKey === "json" ? "Copied!" : "Copy JSON"}
              </button>
            </div>
            <pre className="twiggy-scroll overflow-x-auto rounded-xl bg-[#1C1917] p-3 font-mono text-[10.5px] leading-relaxed text-[#FAF8F5]">
              {claudeConfig}
            </pre>
          </div>
        </section>
      </div>

      {/* Active Sessions & MCP Tokens */}
      <section className="rounded-2xl border border-[#E8E2D9] bg-white p-6 shadow-[0_2px_10px_rgba(28,25,23,0.04)] space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#F2EDE5] pb-3">
          <div className="flex items-center gap-2">
            <Shield className="h-5 w-5 text-[#1C1917]" />
            <div>
              <h2 className="text-base font-bold text-[#1C1917]">
                Active Sessions &amp; MCP Tokens
              </h2>
              <p className="text-xs text-[#6B635B]">
                Revoke individual tokens or sign out of every connected device immediately.
              </p>
            </div>
          </div>
          <button
            type="button"
            disabled={signingOutAll}
            onClick={() => void handleSignOutAll()}
            className="inline-flex items-center gap-1.5 rounded-xl border border-[#FECACA] bg-[#FEF2F2] px-3.5 py-2 text-xs font-bold text-[#B91C1C] hover:bg-[#FEE2E2] disabled:opacity-50 transition-colors cursor-pointer"
          >
            {signingOutAll ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <LogOut className="h-3.5 w-3.5" />
            )}
            Sign Out All Devices
          </button>
        </div>

        {tokensLoading ? (
          <div className="flex items-center justify-center py-6">
            <Loader2 className="h-5 w-5 animate-spin text-[#E8531E]" />
          </div>
        ) : tokens.length === 0 ? (
          <p className="py-4 text-center text-xs text-[#6B635B]">
            No active tokens found.
          </p>
        ) : (
          <div className="divide-y divide-[#F2EDE5]">
            {tokens.map((tok) => {
              const scope = tok.scope ?? "web";
              const scopeBadge =
                scope === "mcp"
                  ? "bg-[#FFF1EB] text-[#E8531E] border-[#FFD5C4]"
                  : scope === "internal"
                  ? "bg-[#FFFBEB] text-[#B45309] border-[#FDE68A]"
                  : "bg-[#ECFDF5] text-[#15803D] border-[#BBF7D0]";
              const prefix = tok.maskedPrefix ?? tok.prefix ?? "twg_…";
              const busy = revokingId === tok.id;

              return (
                <div
                  key={tok.id}
                  className="flex flex-wrap items-center justify-between gap-3 py-3 text-xs"
                >
                  <div className="min-w-0 flex-1 space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-bold text-[#1C1917]">
                        {tok.label ?? "API Token"}
                      </span>
                      <span
                        className={`rounded-full border px-2 py-0.5 font-mono text-[10px] font-semibold uppercase ${scopeBadge}`}
                      >
                        {scope}
                      </span>
                      <code className="rounded bg-[#FAF8F5] border border-[#E8E2D9] px-1.5 py-0.5 font-mono text-[10px] text-[#6B635B]">
                        {prefix}
                      </code>
                    </div>
                    <div className="flex flex-wrap items-center gap-3 text-[11px] text-[#6B635B]">
                      <span>
                        Last used:{" "}
                        {tok.lastUsedAt
                          ? new Date(tok.lastUsedAt).toLocaleString("en-IN", {
                              dateStyle: "short",
                              timeStyle: "short",
                            })
                          : "Never"}
                      </span>
                      {tok.expiresAt && (
                        <span>
                          Expires:{" "}
                          {new Date(tok.expiresAt).toLocaleDateString("en-IN", {
                            dateStyle: "medium",
                          })}
                        </span>
                      )}
                    </div>
                  </div>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void handleRevokeToken(tok.id)}
                    className="inline-flex items-center gap-1 rounded-lg border border-[#E8E2D9] bg-white px-2.5 py-1.5 text-[11px] font-semibold text-[#B91C1C] hover:border-[#FECACA] hover:bg-[#FEF2F2] disabled:opacity-50 cursor-pointer"
                  >
                    {busy ? (
                      <Loader2 className="h-3 w-3 animate-spin" />
                    ) : (
                      <Trash2 className="h-3 w-3" />
                    )}
                    Revoke
                  </button>
                </div>
              );
            })}
          </div>
        )}
      </section>
    </div>
  );
}

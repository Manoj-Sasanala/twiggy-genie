"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import {
  Flame,
  ShieldCheck,
  Loader2,
  MapPin,
  Wallet,
  ArrowRight,
  AlertCircle,
} from "lucide-react";
import { ALLERGENS, CITIES, DIETS, type City, type Diet } from "@/lib/types";

const DIET_CARDS: Array<{
  value: Diet;
  label: string;
  desc: string;
  badge: string;
}> = [
  {
    value: "jain",
    label: "Jain",
    desc: "Strict Jain-friendly only",
    badge: "bg-[#FFFBEB] text-[#B45309] border-[#FDE68A]",
  },
  {
    value: "veg",
    label: "Vegetarian",
    desc: "Pure veg, no egg/meat",
    badge: "bg-[#ECFDF5] text-[#15803D] border-[#BBF7D0]",
  },
  {
    value: "eggetarian",
    label: "Eggetarian",
    desc: "Veg & egg dishes",
    badge: "bg-[#FFFBEB] text-[#B45309] border-[#FCD34D]",
  },
  {
    value: "nonveg",
    label: "Non-Veg",
    desc: "All cuisines unlocked",
    badge: "bg-[#FEF2F2] text-[#B91C1C] border-[#FECACA]",
  },
];

function formatAllergen(a: string): string {
  return a
    .replace(/_/g, " ")
    .replace(/\b\w/g, (c) => c.toUpperCase());
}

export default function AuthPage() {
  const router = useRouter();
  const [mode, setMode] = useState<"login" | "signup">("signup");

  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [name, setName] = useState("");
  const [city, setCity] = useState<City>("Bengaluru");
  const [address, setAddress] = useState("");
  const [diet, setDiet] = useState<Diet>("veg");
  const [allergens, setAllergens] = useState<string[]>([]);
  const [defaultBudget, setDefaultBudget] = useState("500");

  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  function toggleAllergen(a: string) {
    setAllergens((prev) =>
      prev.includes(a) ? prev.filter((x) => x !== a) : [...prev, a]
    );
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      const endpoint =
        mode === "signup" ? "/api/auth/signup" : "/api/auth/login";
      const payload =
        mode === "signup"
          ? {
              email: email.trim(),
              password,
              name: name.trim(),
              city,
              ...(address.trim() ? { address: address.trim() } : {}),
              diet,
              allergens,
              defaultBudget: Math.max(50, Number(defaultBudget) || 500),
            }
          : {
              email: email.trim(),
              password,
            };

      const res = await fetch(endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify(payload),
      });

      const data = await res.json().catch(() => null);
      if (!res.ok) {
        setError(
          data?.error?.message ??
            (mode === "signup"
              ? "Could not create account."
              : "Invalid email or password.")
        );
        return;
      }

      router.push("/");
      router.refresh();
    } catch {
      setError("Network error. Please try again.");
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="mx-auto flex min-h-[calc(100vh-4rem)] max-w-5xl items-center px-4 py-10 sm:px-6">
      <div className="grid w-full grid-cols-1 overflow-hidden rounded-3xl border border-[#E8E2D9] bg-white shadow-[0_12px_40px_rgba(28,25,23,0.06)] lg:grid-cols-12">
        {/* Left Editorial Column */}
        <div className="flex flex-col justify-between bg-[#1C1917] p-8 text-[#FAF8F5] lg:col-span-5">
          <div>
            <div className="inline-flex items-center gap-2 rounded-full border border-white/15 bg-white/10 px-3 py-1 text-xs font-semibold text-[#FFD5C4]">
              <Flame className="h-3.5 w-3.5 text-[#E8531E]" />
              Twiggy Genie
            </div>
            <h1 className="mt-6 text-3xl font-extrabold leading-tight tracking-tight">
              AI food ordering with{" "}
              <span className="text-[#E8531E]">hard safety rules</span>.
            </h1>
            <p className="mt-4 text-sm leading-relaxed text-[#CFC8C0]">
              Your diet preferences and allergen list are enforced in code at
              every layer — REST API, remote{" "}
              <code className="font-mono text-white">/mcp</code> server, and
              Genie chat. Prompt injections can&apos;t bypass your shield.
            </p>
          </div>

          <div className="mt-8 space-y-3 border-t border-white/10 pt-6 text-xs text-[#CFC8C0]">
            <div className="flex items-start gap-2.5">
              <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-[#4ADE80]" />
              <span>
                120 restaurants &amp; 3,000 dishes across 6 Indian cities
              </span>
            </div>
            <div className="flex items-start gap-2.5">
              <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-[#4ADE80]" />
              <span>
                Two-step confirmation above ₹2,000 &amp; single-use preview IDs
              </span>
            </div>
            <div className="flex items-start gap-2.5">
              <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-[#4ADE80]" />
              <span>
                Mint your personal Bearer token for Claude Desktop or Cursor
              </span>
            </div>
          </div>
        </div>

        {/* Right Form Column */}
        <div className="p-6 sm:p-8 lg:col-span-7">
          {/* Toggle */}
          <div className="flex rounded-xl border border-[#E8E2D9] bg-[#FAF8F5] p-1">
            <button
              type="button"
              onClick={() => {
                setMode("signup");
                setError(null);
              }}
              className={`flex-1 rounded-lg py-2 text-sm font-bold transition-colors cursor-pointer ${
                mode === "signup"
                  ? "bg-white text-[#1C1917] shadow-sm"
                  : "text-[#6B635B] hover:text-[#1C1917]"
              }`}
            >
              Create Account
            </button>
            <button
              type="button"
              onClick={() => {
                setMode("login");
                setError(null);
              }}
              className={`flex-1 rounded-lg py-2 text-sm font-bold transition-colors cursor-pointer ${
                mode === "login"
                  ? "bg-white text-[#1C1917] shadow-sm"
                  : "text-[#6B635B] hover:text-[#1C1917]"
              }`}
            >
              Sign In
            </button>
          </div>

          <form onSubmit={handleSubmit} className="mt-6 space-y-4">
            {mode === "signup" && (
              <div>
                <label className="mb-1 block text-xs font-semibold text-[#1C1917]">
                  Full Name
                </label>
                <input
                  type="text"
                  required
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="Aarav Sharma"
                  className="w-full rounded-xl border border-[#E8E2D9] bg-[#FAF8F5] px-3.5 py-2.5 text-sm text-[#1C1917] focus:border-[#E8531E] focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#E8531E]/15"
                />
              </div>
            )}

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div>
                <label className="mb-1 block text-xs font-semibold text-[#1C1917]">
                  Email
                </label>
                <input
                  type="email"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="you@example.com"
                  className="w-full rounded-xl border border-[#E8E2D9] bg-[#FAF8F5] px-3.5 py-2.5 text-sm text-[#1C1917] focus:border-[#E8531E] focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#E8531E]/15"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-semibold text-[#1C1917]">
                  Password
                </label>
                <input
                  type="password"
                  required
                  minLength={mode === "signup" ? 8 : 1}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder={
                    mode === "signup" ? "Min 8 characters" : "Your password"
                  }
                  className="w-full rounded-xl border border-[#E8E2D9] bg-[#FAF8F5] px-3.5 py-2.5 text-sm text-[#1C1917] focus:border-[#E8531E] focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#E8531E]/15"
                />
              </div>
            </div>

            {mode === "signup" && (
              <>
                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                  <div>
                    <label className="mb-1 flex items-center gap-1 text-xs font-semibold text-[#1C1917]">
                      <MapPin className="h-3.5 w-3.5 text-[#E8531E]" />
                      City
                    </label>
                    <select
                      value={city}
                      onChange={(e) => setCity(e.target.value as City)}
                      className="w-full rounded-xl border border-[#E8E2D9] bg-[#FAF8F5] px-3.5 py-2.5 text-sm text-[#1C1917] focus:border-[#E8531E] focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#E8531E]/15"
                    >
                      {CITIES.map((c) => (
                        <option key={c} value={c}>
                          {c}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="mb-1 flex items-center gap-1 text-xs font-semibold text-[#1C1917]">
                      <Wallet className="h-3.5 w-3.5 text-[#E8531E]" />
                      Default Budget (₹)
                    </label>
                    <input
                      type="number"
                      min={50}
                      max={100000}
                      value={defaultBudget}
                      onChange={(e) => setDefaultBudget(e.target.value)}
                      className="w-full rounded-xl border border-[#E8E2D9] bg-[#FAF8F5] px-3.5 py-2.5 font-mono text-sm text-[#1C1917] tabular-nums focus:border-[#E8531E] focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#E8531E]/15"
                    />
                  </div>
                </div>

                <div>
                  <label className="mb-1 block text-xs font-semibold text-[#1C1917]">
                    Delivery Address{" "}
                    <span className="font-normal text-[#6B635B]">
                      (optional — defaults to {city} centroid)
                    </span>
                  </label>
                  <input
                    type="text"
                    value={address}
                    onChange={(e) => setAddress(e.target.value)}
                    placeholder={`Flat 402, Indiranagar, ${city}`}
                    className="w-full rounded-xl border border-[#E8E2D9] bg-[#FAF8F5] px-3.5 py-2.5 text-sm text-[#1C1917] focus:border-[#E8531E] focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#E8531E]/15"
                  />
                </div>

                {/* Diet Selector (4 options) */}
                <div>
                  <label className="mb-2 block text-xs font-semibold text-[#1C1917]">
                    Dietary Preference
                  </label>
                  <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                    {DIET_CARDS.map((option) => {
                      const active = diet === option.value;
                      return (
                        <button
                          key={option.value}
                          type="button"
                          onClick={() => setDiet(option.value)}
                          className={`rounded-xl border p-2.5 text-left transition-all cursor-pointer ${
                            active
                              ? "border-[#E8531E] bg-[#FFF1EB] ring-2 ring-[#E8531E]/20"
                              : "border-[#E8E2D9] bg-[#FAF8F5] hover:border-[#D3C9BC]"
                          }`}
                        >
                          <span
                            className={`inline-block rounded-full border px-2 py-0.5 text-[10px] font-bold ${option.badge}`}
                          >
                            {option.label}
                          </span>
                          <p className="mt-1.5 text-[10px] leading-snug text-[#6B635B]">
                            {option.desc}
                          </p>
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* Allergen Chips */}
                <div>
                  <label className="mb-2 block text-xs font-semibold text-[#1C1917]">
                    Allergens to Block Automatically
                  </label>
                  <div className="flex flex-wrap gap-2">
                    {ALLERGENS.map((a) => {
                      const selected = allergens.includes(a);
                      return (
                        <button
                          key={a}
                          type="button"
                          onClick={() => toggleAllergen(a)}
                          className={`rounded-full border px-3 py-1.5 text-xs font-semibold transition-colors cursor-pointer ${
                            selected
                              ? "border-[#B91C1C] bg-[#FEF2F2] text-[#B91C1C]"
                              : "border-[#E8E2D9] bg-white text-[#6B635B] hover:border-[#D3C9BC] hover:text-[#1C1917]"
                          }`}
                        >
                          {selected ? "✕ " : ""}
                          {formatAllergen(a)}
                        </button>
                      );
                    })}
                  </div>
                </div>
              </>
            )}

            {error && (
              <div className="flex items-start gap-2 rounded-xl border border-[#FECACA] bg-[#FEF2F2] px-3.5 py-2.5 text-xs font-medium text-[#B91C1C]">
                <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
                <span>{error}</span>
              </div>
            )}

            <button
              type="submit"
              disabled={loading}
              className="mt-2 flex w-full items-center justify-center gap-2 rounded-xl bg-[#E8531E] px-5 py-3 text-sm font-bold text-white shadow-sm shadow-[#E8531E]/25 transition-colors hover:bg-[#CF4617] disabled:opacity-50 cursor-pointer"
            >
              {loading ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <>
                  {mode === "signup"
                    ? "Create Account & Open Genie"
                    : "Sign In"}
                  <ArrowRight className="h-4 w-4" />
                </>
              )}
            </button>
          </form>
        </div>
      </div>
    </div>
  );
}

"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import {
  Flame,
  MessageSquareText,
  ReceiptText,
  UserCircle2,
  LogOut,
  Menu,
  X,
  MapPin,
  ShieldCheck,
  Activity,
} from "lucide-react";

interface NavUser {
  name?: string;
  city?: string;
  diet?: string;
  allergens?: string[];
}

const DIET_STYLE: Record<string, { label: string; className: string }> = {
  jain: {
    label: "Jain",
    className: "bg-[#FFFBEB] text-[#B45309] border-[#FDE68A]",
  },
  veg: {
    label: "Veg",
    className: "bg-[#ECFDF5] text-[#15803D] border-[#BBF7D0]",
  },
  eggetarian: {
    label: "Egg",
    className: "bg-[#FFFBEB] text-[#B45309] border-[#FCD34D]",
  },
  nonveg: {
    label: "Non-Veg",
    className: "bg-[#FEF2F2] text-[#B91C1C] border-[#FECACA]",
  },
};

const NAV_LINKS = [
  { href: "/", label: "Genie Chat", icon: MessageSquareText },
  { href: "/orders", label: "Orders", icon: ReceiptText },
  { href: "/profile", label: "Profile & MCP", icon: UserCircle2 },
  { href: "/status", label: "Status", icon: Activity },
];

export function Navbar() {
  const pathname = usePathname();
  const router = useRouter();
  const [user, setUser] = useState<NavUser | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [mobileOpen, setMobileOpen] = useState(false);

  useEffect(() => {
    let active = true;
    fetch("/api/profile", { credentials: "include" })
      .then(async (res) => {
        if (!res.ok) return null;
        const data = await res.json();
        return (data?.profile ?? data?.user ?? data) as NavUser;
      })
      .then((u) => {
        if (active) {
          setUser(u && (u.city || u.diet || u.name) ? u : null);
          setLoaded(true);
        }
      })
      .catch(() => {
        if (active) {
          setUser(null);
          setLoaded(true);
        }
      });
    return () => {
      active = false;
    };
  }, [pathname]);

  async function handleLogout() {
    try {
      await fetch("/api/auth/logout", { method: "POST" });
    } catch {
      // ignore
    }
    setUser(null);
    setMobileOpen(false);
    router.push("/auth");
    router.refresh();
  }

  const dietMeta = user?.diet ? DIET_STYLE[user.diet] ?? DIET_STYLE.veg : null;

  return (
    <header className="sticky top-0 z-40 border-b border-[#E8E2D9] bg-[#FAF8F5]/92 backdrop-blur-md">
      <div className="mx-auto flex h-15 max-w-[1440px] items-center justify-between gap-4 px-4 sm:px-6">
        {/* Brand */}
        <Link
          href="/"
          className="flex items-center gap-2.5 shrink-0 group focus:outline-none"
        >
          <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-[#E8531E] text-white shadow-sm shadow-[#E8531E]/25 transition-transform group-hover:scale-105">
            <Flame className="h-5 w-5" strokeWidth={2.25} />
          </span>
          <div className="flex flex-col leading-none">
            <span className="text-[17px] font-extrabold tracking-tight text-[#1C1917]">
              Twiggy <span className="text-[#E8531E]">Genie</span>
            </span>
            <span className="mt-0.5 text-[10px] font-medium uppercase tracking-[0.14em] text-[#6B635B]">
              MCP Food Commerce
            </span>
          </div>
        </Link>

        {/* Desktop Nav */}
        <nav className="hidden md:flex items-center gap-1 rounded-full border border-[#E8E2D9] bg-white p-1 shadow-[0_1px_2px_rgba(28,25,23,0.04)]">
          {NAV_LINKS.map(({ href, label, icon: Icon }) => {
            const active =
              href === "/" ? pathname === "/" : pathname.startsWith(href);
            return (
              <Link
                key={href}
                href={href}
                className={`flex items-center gap-1.5 rounded-full px-3.5 py-1.5 text-[13px] font-semibold transition-colors ${
                  active
                    ? "bg-[#E8531E] text-white shadow-sm"
                    : "text-[#6B635B] hover:bg-[#FAF8F5] hover:text-[#1C1917]"
                }`}
              >
                <Icon className="h-3.5 w-3.5" />
                {label}
              </Link>
            );
          })}
        </nav>

        {/* Right User Context */}
        <div className="hidden md:flex items-center gap-2.5">
          {loaded && user ? (
            <>
              <Link
                href="/profile"
                className="flex items-center gap-2 rounded-full border border-[#E8E2D9] bg-white px-3 py-1.5 text-xs font-medium text-[#1C1917] hover:border-[#D3C9BC] transition-colors"
              >
                {user.city && (
                  <span className="flex items-center gap-1 text-[#6B635B]">
                    <MapPin className="h-3.5 w-3.5 text-[#E8531E]" />
                    {user.city}
                  </span>
                )}
                {dietMeta && (
                  <span
                    className={`rounded-full border px-2 py-0.5 text-[11px] font-semibold ${dietMeta.className}`}
                  >
                    {dietMeta.label}
                  </span>
                )}
                {user.allergens && user.allergens.length > 0 && (
                  <span className="flex items-center gap-1 rounded-full bg-[#FEF2F2] border border-[#FECACA] px-2 py-0.5 text-[11px] font-semibold text-[#B91C1C]">
                    <ShieldCheck className="h-3 w-3" />
                    {user.allergens.length} safe
                  </span>
                )}
              </Link>
              <button
                type="button"
                onClick={handleLogout}
                title="Sign out"
                className="flex h-8 w-8 items-center justify-center rounded-full border border-[#E8E2D9] bg-white text-[#6B635B] hover:border-[#FECACA] hover:bg-[#FEF2F2] hover:text-[#B91C1C] transition-colors cursor-pointer"
              >
                <LogOut className="h-3.5 w-3.5" />
              </button>
            </>
          ) : loaded ? (
            <Link
              href="/auth"
              className="rounded-full bg-[#1C1917] px-4 py-1.5 text-[13px] font-semibold text-white hover:bg-[#E8531E] transition-colors"
            >
              Sign in
            </Link>
          ) : (
            <div className="h-8 w-24 animate-pulse rounded-full bg-[#EDE7DD]" />
          )}
        </div>

        {/* Mobile menu toggle */}
        <button
          type="button"
          onClick={() => setMobileOpen((v) => !v)}
          className="flex md:hidden h-9 w-9 items-center justify-center rounded-xl border border-[#E8E2D9] bg-white text-[#1C1917]"
          aria-label="Toggle navigation menu"
        >
          {mobileOpen ? <X className="h-4.5 w-4.5" /> : <Menu className="h-4.5 w-4.5" />}
        </button>
      </div>

      {/* Mobile Dropdown */}
      {mobileOpen && (
        <div className="border-t border-[#E8E2D9] bg-white px-4 py-3 md:hidden">
          <div className="flex flex-col gap-1">
            {NAV_LINKS.map(({ href, label, icon: Icon }) => {
              const active =
                href === "/" ? pathname === "/" : pathname.startsWith(href);
              return (
                <Link
                  key={href}
                  href={href}
                  onClick={() => setMobileOpen(false)}
                  className={`flex items-center gap-2 rounded-xl px-3 py-2.5 text-sm font-semibold ${
                    active
                      ? "bg-[#FFF1EB] text-[#E8531E]"
                      : "text-[#1C1917] hover:bg-[#FAF8F5]"
                  }`}
                >
                  <Icon className="h-4 w-4" />
                  {label}
                </Link>
              );
            })}
          </div>
          <div className="mt-3 border-t border-[#E8E2D9] pt-3 flex items-center justify-between">
            {user ? (
              <>
                <div className="flex items-center gap-2 text-xs">
                  <span className="font-semibold text-[#1C1917]">
                    {user.city ?? "Bengaluru"}
                  </span>
                  {dietMeta && (
                    <span
                      className={`rounded-full border px-2 py-0.5 text-[11px] font-semibold ${dietMeta.className}`}
                    >
                      {dietMeta.label}
                    </span>
                  )}
                </div>
                <button
                  type="button"
                  onClick={handleLogout}
                  className="flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-semibold text-[#B91C1C] hover:bg-[#FEF2F2]"
                >
                  <LogOut className="h-3.5 w-3.5" />
                  Sign out
                </button>
              </>
            ) : (
              <Link
                href="/auth"
                onClick={() => setMobileOpen(false)}
                className="w-full rounded-xl bg-[#E8531E] py-2 text-center text-sm font-semibold text-white"
              >
                Sign in / Create account
              </Link>
            )}
          </div>
        </div>
      )}
    </header>
  );
}

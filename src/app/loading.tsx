import { Flame } from "lucide-react";

export default function Loading() {
  return (
    <div className="mx-auto flex min-h-[65vh] max-w-4xl flex-col items-center justify-center px-4 py-12">
      <div className="relative flex h-14 w-14 items-center justify-center rounded-2xl bg-[#FFF1EB] text-[#E8531E] shadow-sm">
        <span className="animate-pulse-ring absolute inset-0 rounded-2xl bg-[#E8531E]/25" />
        <Flame className="relative h-7 w-7" />
      </div>
      <p className="mt-4 text-sm font-semibold text-[#1C1917]">
        Heating up Twiggy Genie…
      </p>
      <p className="mt-1 text-xs text-[#6B635B]">
        Syncing your safety profile and live kitchen data
      </p>
    </div>
  );
}

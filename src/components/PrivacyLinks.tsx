"use client";

import Link from "next/link";
import { t } from "@/lib/i18n";

export function PrivacyLinks() {
  return (
    <div className="mt-6 flex flex-wrap gap-x-6 text-[14px] font-semibold text-ink-2">
      <Link className="py-3 underline underline-offset-4" href="/privacy/">{t("Политика конфиденциальности")}</Link>
      <Link className="py-3 underline underline-offset-4" href="/delete-account/">{t("Удалить аккаунт")}</Link>
    </div>
  );
}

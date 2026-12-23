import { Suspense } from "react";

import { ResetPasswordPanel } from "@/components/ResetPasswordPanel";
import { BRAND } from "@/config/brand";

export const metadata = {
  title: `Reset Password — ${BRAND.name}`,
};

export default function ResetPasswordPage() {
  return (
    <main className="min-h-screen w-full flex flex-col items-center justify-center px-4 sm:px-6 py-10">
      <Suspense
        fallback={
          <section className="w-full max-w-lg mx-auto glass-panel rounded-md p-8 text-center text-body-md text-on-surface-muted">
            Loading...
          </section>
        }
      >
        <ResetPasswordPanel />
      </Suspense>
    </main>
  );
}

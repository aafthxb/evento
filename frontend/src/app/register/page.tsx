import { Suspense } from "react";

import {
  AuthCardSkeleton,
  StudentRegistrationForm,
} from "@/components/StudentRegistrationForm";
import { BRAND } from "@/config/brand";

export const metadata = {
  title: `Sign In & Registration — ${BRAND.name}`,
};

export default function RegisterPage() {
  return (
    <Suspense fallback={<AuthCardSkeleton />}>
      <StudentRegistrationForm />
    </Suspense>
  );
}

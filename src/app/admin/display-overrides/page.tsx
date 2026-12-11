import { redirect } from 'next/navigation';
import { adminHref } from '@/src/components/admin/adminNavigation';

export default function DisplayOverridesPage() {
  redirect(adminHref('database', 'display-overrides'));
}

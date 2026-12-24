'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { Toaster } from 'sonner';
import type { UIConfigSections } from '@/lib/config/types';
import SetupConfig from './SetupConfig';

export default function SetupWizard({
  children,
  rwkvReady,
}: {
  children?: React.ReactNode;
  rwkvReady?: boolean;
  configSections: UIConfigSections;
}) {
  const pathname = usePathname();
  if (pathname === '/rwkv') return <>{children}</>;
  return (
    <main className="flex min-h-dvh items-center justify-center bg-light-primary dark:bg-dark-primary">
      <Link
        href="/rwkv"
        className="absolute top-5 right-6 text-sm font-medium text-teal-700 dark:text-teal-300"
      >
        {rwkvReady ? '进入 RWKV Deep Research →' : '使用 RWKV 搜索 →'}
      </Link>
      <SetupConfig />
      <Toaster />
    </main>
  );
}

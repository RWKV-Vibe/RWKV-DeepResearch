export const dynamic = 'force-dynamic';

import type { Metadata } from 'next';
import localFont from 'next/font/local';
import './globals.css';
import Sidebar from '@/components/Sidebar';
import { Toaster } from 'sonner';
import ThemeProvider from '@/components/theme/Provider';
import configManager from '@/lib/config';
import SetupWizard from '@/components/Setup/SetupWizard';
import { ChatProvider } from '@/lib/hooks/useChat';

// Vendored from @fontsource-variable/montserrat 5.3.1 (OFL 1.1).
const montserrat = localFont({
  src: './fonts/montserrat-latin.woff2',
  weight: '100 900',
  display: 'swap',
  variable: '--font-montserrat',
  fallback: ['Arial', 'sans-serif'],
});

export const metadata: Metadata = {
  title: 'RWKV Deep Research',
  description: '拆解研究问题，并发检索网页，生成带引用的研究报告。',
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  const setupComplete = configManager.isSetupComplete();
  const configSections = configManager.getUIConfigSections();

  return (
    <html className="h-full" lang="zh-CN" suppressHydrationWarning>
      <body className={`${montserrat.variable} h-full font-sans antialiased`}>
        <ThemeProvider>
          {setupComplete ? (
            <ChatProvider>
              <Sidebar>{children}</Sidebar>
              <Toaster
                toastOptions={{
                  unstyled: true,
                  classNames: {
                    toast:
                      'bg-light-secondary dark:bg-dark-secondary dark:text-white/70 text-black-70 rounded-lg p-4 flex flex-row items-center space-x-2',
                  },
                }}
              />
            </ChatProvider>
          ) : (
            <SetupWizard
              configSections={configSections}
              rwkvReady={!!process.env.RWKV_API_KEY}
            >
              {children}
            </SetupWizard>
          )}
        </ThemeProvider>
      </body>
    </html>
  );
}

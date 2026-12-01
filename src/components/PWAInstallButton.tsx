import { Download, Smartphone, X } from 'lucide-react';
import { useState } from 'react';
import { usePWAInstall } from '../hooks/usePWAInstall.ts';

interface PWAInstallButtonProps {
  variant?: 'compact' | 'full';
}

export function PWAInstallButton({
  variant = 'compact',
}: PWAInstallButtonProps) {
  const { isInstallable, isInstalled, isIOS, install } = usePWAInstall();
  const [showGuide, setShowGuide] = useState(false);

  if (isInstalled) {
    return null;
  }

  if (isInstallable) {
    return (
      <button
        type="button"
        onClick={() => void install()}
        aria-label="Install Hisaab app"
        className={
          variant === 'full'
            ? 'inline-flex min-h-[40px] items-center gap-1.5 rounded-xl bg-[#111111] px-3.5 py-2 text-xs font-semibold text-white hover:bg-[#262626]'
            : 'inline-flex min-h-[40px] shrink-0 items-center gap-1.5 whitespace-nowrap rounded-xl border border-[#E7E5DF] bg-white px-3 py-1.5 text-xs font-medium text-[#111111] transition-colors hover:border-[#111111]/40 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#111111]'
        }
      >
        <Download className="h-3.5 w-3.5" aria-hidden="true" />
        <span>{variant === 'full' ? 'Install App' : 'App'}</span>
      </button>
    );
  }

  if (!isIOS && variant !== 'full') {
    return null;
  }

  return (
    <>
      <button
        type="button"
        onClick={() => setShowGuide(true)}
        aria-label="Install Hisaab on phone"
        className={
          variant === 'full'
            ? 'inline-flex min-h-[40px] shrink-0 items-center gap-1.5 rounded-xl bg-white px-3.5 py-2 text-xs font-semibold text-[#111111] hover:bg-[#ECEAE4]'
            : 'inline-flex min-h-[40px] shrink-0 items-center gap-1.5 whitespace-nowrap rounded-xl border border-[#E7E5DF] bg-white px-3 py-1.5 text-xs font-medium text-[#111111] transition-colors hover:border-[#111111]/40'
        }
      >
        <Smartphone className="h-3.5 w-3.5 text-[#666666]" aria-hidden="true" />
        <span>{variant === 'full' ? 'Add to Phone' : 'App'}</span>
      </button>

      {showGuide && (
        <div
          className="animate-backdrop-in fixed inset-0 z-50 flex items-end justify-center bg-black/45 backdrop-blur-[2px] sm:items-center sm:p-4"
          role="presentation"
          onClick={(e) => {
            if (e.target === e.currentTarget) setShowGuide(false);
          }}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="pwa-install-guide-title"
            className="animate-sheet-up w-full max-w-[440px] rounded-t-3xl bg-white p-5 shadow-xl sm:rounded-2xl"
          >
            <div className="mb-2 sm:hidden" aria-hidden="true">
              <div className="mx-auto h-1 w-10 rounded-full bg-[#D6D3CB]" />
            </div>
            <div className="flex items-center justify-between gap-2">
              <h3
                id="pwa-install-guide-title"
                className="text-sm font-semibold text-[#111111]"
              >
                Install Hisaab on Your Phone
              </h3>
              <button
                type="button"
                onClick={() => setShowGuide(false)}
                aria-label="Close install guide"
                className="inline-flex min-h-[40px] min-w-[40px] items-center justify-center rounded-xl text-[#666666] hover:bg-[#F6F6F3] hover:text-[#111111]"
              >
                <X className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>
            {isIOS ? (
              <ol className="mt-3 space-y-2 text-xs leading-relaxed text-[#666666]">
                <li>
                  1. Tap the <strong className="text-[#111111]">Share</strong> button in Safari&rsquo;s toolbar.
                </li>
                <li>
                  2. Scroll down and tap{' '}
                  <strong className="text-[#111111]">Add to Home Screen</strong>.
                </li>
                <li>
                  3. Open Hisaab from your home screen for full-screen app mode &amp; offline access.
                </li>
              </ol>
            ) : (
              <ol className="mt-3 space-y-2 text-xs leading-relaxed text-[#666666]">
                <li>
                  1. Open this page in <strong className="text-[#111111]">Chrome on Android</strong>.
                </li>
                <li>
                  2. Tap the <strong className="text-[#111111]">⋮ menu</strong> in the top-right and select{' '}
                  <strong className="text-[#111111]">Install app</strong> (or Add to Home screen).
                </li>
                <li>
                  3. Android installs Hisaab as a standalone app icon with offline support and instant UPI app redirects.
                </li>
              </ol>
            )}
            <button
              type="button"
              onClick={() => setShowGuide(false)}
              className="mt-4 min-h-[44px] w-full rounded-xl bg-[#111111] px-4 py-2 text-xs font-semibold text-white hover:bg-[#262626]"
            >
              Got it
            </button>
          </div>
        </div>
      )}
    </>
  );
}

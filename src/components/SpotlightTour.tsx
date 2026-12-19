import React, { useCallback, useEffect, useState } from 'react';
import { ArrowLeft, ArrowRight, Check, Sparkles, X } from 'lucide-react';

interface TourStep {
  selector: string;
  title: string;
  description: string;
  requiresMobileDrawer?: boolean;
  preferredPlacement?: 'right' | 'bottom' | 'left';
}

const TOUR_STEPS: TourStep[] = [
  {
    selector: '[data-tour="sidebar-nav"]',
    title: 'Workspace Navigation',
    description:
      'Use this sidebar to move between your daily Overview, Source Library, Categories, Digest Preview, News Archive, and Settings.',
    requiresMobileDrawer: true,
    preferredPlacement: 'right',
  },
  {
    selector: '[data-tour="collect-btn"]',
    title: 'Collect Latest News Anytime',
    description:
      'Click Collect Now whenever you want to fetch fresh updates across AI labs, Media Tech, Major Studios, LinkedIn, and Confluence.',
    requiresMobileDrawer: false,
    preferredPlacement: 'bottom',
  },
  {
    selector: '[data-tour="nav-digest"]',
    title: 'Daily Digest Preview',
    description:
      'Open Digest Preview to read top stories in clean Briefing Cards, inspect the email layout, or send the briefing directly via Gmail.',
    requiresMobileDrawer: true,
    preferredPlacement: 'right',
  },
  {
    selector: '[data-tour="nav-archive"]',
    title: 'News Archive & Weekly Insights',
    description:
      'Browse, filter, recategorize, and bookmark important stories in the News Archive for your team brainstorming sessions.',
    requiresMobileDrawer: true,
    preferredPlacement: 'right',
  },
  {
    selector: '[data-tour="nav-settings"]',
    title: 'Settings & Execution Logs',
    description:
      'Your initial setup is complete and hidden. Adjust your password, schedule, optional Google Workspace link, and pipeline Execution Logs here.',
    requiresMobileDrawer: true,
    preferredPlacement: 'right',
  },
  {
    selector: '[data-tour="logout-btn"]',
    title: 'Log Out When Finished',
    description:
      'Use Log Out in the sidebar footer to end your session cleanly. Next time, sign back in with your Email ID & Password or Google.',
    requiresMobileDrawer: true,
    preferredPlacement: 'right',
  },
];

interface SpotlightTourProps {
  open: boolean;
  onComplete: () => void;
  onSetMobileMenuOpen: (open: boolean) => void;
}

interface TargetRect {
  top: number;
  left: number;
  width: number;
  height: number;
}

function findVisibleElement(selector: string): HTMLElement | null {
  const candidates = Array.from(document.querySelectorAll<HTMLElement>(selector));
  for (const el of candidates) {
    const rect = el.getBoundingClientRect();
    if (rect.width > 0 && rect.height > 0) {
      return el;
    }
  }
  return null;
}

export const SpotlightTour: React.FC<SpotlightTourProps> = ({
  open,
  onComplete,
  onSetMobileMenuOpen,
}) => {
  const [stepIndex, setStepIndex] = useState(0);
  const [targetRect, setTargetRect] = useState<TargetRect | null>(null);

  const currentStep = TOUR_STEPS[stepIndex] || TOUR_STEPS[0];

  useEffect(() => {
    if (open) {
      setStepIndex(0);
    }
  }, [open]);

  const measureTarget = useCallback(() => {
    if (!open) return;
    const el = findVisibleElement(currentStep.selector);
    if (!el) {
      setTargetRect(null);
      return;
    }
    const r = el.getBoundingClientRect();
    setTargetRect({
      top: r.top,
      left: r.left,
      width: r.width,
      height: r.height,
    });
  }, [open, currentStep.selector]);

  useEffect(() => {
    if (!open) return;
    const isDesktop = window.innerWidth >= 1024;
    if (!isDesktop) {
      onSetMobileMenuOpen(Boolean(currentStep.requiresMobileDrawer));
    }

    const timer = window.setTimeout(() => {
      const el = findVisibleElement(currentStep.selector);
      if (el) {
        el.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
      }
      measureTarget();
    }, 80);

    window.addEventListener('resize', measureTarget);
    window.addEventListener('scroll', measureTarget, true);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener('resize', measureTarget);
      window.removeEventListener('scroll', measureTarget, true);
    };
  }, [open, currentStep, measureTarget, onSetMobileMenuOpen]);

  const handleFinish = useCallback(() => {
    onSetMobileMenuOpen(false);
    onComplete();
  }, [onComplete, onSetMobileMenuOpen]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        handleFinish();
      } else if (e.key === 'ArrowRight') {
        if (stepIndex < TOUR_STEPS.length - 1) {
          setStepIndex((i) => i + 1);
        } else {
          handleFinish();
        }
      } else if (e.key === 'ArrowLeft' && stepIndex > 0) {
        setStepIndex((i) => i - 1);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, stepIndex, handleFinish]);

  if (!open) return null;

  const pad = 6;
  const vw = typeof window !== 'undefined' ? window.innerWidth : 1280;
  const vh = typeof window !== 'undefined' ? window.innerHeight : 800;
  const cardWidth = Math.min(352, vw - 24);
  const estimatedCardHeight = 230;

  let popoverStyle: React.CSSProperties = {
    top: Math.max(20, (vh - estimatedCardHeight) / 2),
    left: Math.max(12, (vw - cardWidth) / 2),
    width: cardWidth,
  };

  if (targetRect) {
    if (currentStep.preferredPlacement === 'right' && targetRect.left + targetRect.width + cardWidth + 28 < vw) {
      popoverStyle = {
        top: Math.min(Math.max(16, targetRect.top - 8), vh - estimatedCardHeight - 16),
        left: targetRect.left + targetRect.width + 18,
        width: cardWidth,
      };
    } else if (targetRect.top + targetRect.height + estimatedCardHeight + 24 < vh) {
      popoverStyle = {
        top: targetRect.top + targetRect.height + 16,
        left: Math.min(Math.max(12, targetRect.left + targetRect.width - cardWidth), vw - cardWidth - 12),
        width: cardWidth,
      };
    } else {
      popoverStyle = {
        top: Math.max(16, targetRect.top - estimatedCardHeight - 16),
        left: Math.min(Math.max(12, targetRect.left), vw - cardWidth - 12),
        width: cardWidth,
      };
    }
  }

  const isLast = stepIndex === TOUR_STEPS.length - 1;

  return (
    <div className="fixed inset-0 z-[70]" role="dialog" aria-modal="true" aria-label="Workspace Walkthrough">
      {/* Click-blocking backdrop when no cutout or around cutout */}
      {!targetRect && <div className="fixed inset-0 bg-slate-950/60" />}

      {targetRect && (
        <>
          <div className="fixed inset-0 bg-transparent" />
          <div
            className="pointer-events-none fixed rounded-lg border-2 border-[#6558F5] transition-all duration-200"
            style={{
              top: Math.max(2, targetRect.top - pad),
              left: Math.max(2, targetRect.left - pad),
              width: targetRect.width + pad * 2,
              height: targetRect.height + pad * 2,
              boxShadow: '0 0 0 9999px rgba(15, 23, 42, 0.58)',
            }}
          />
        </>
      )}

      {/* Anchored Walkthrough Popover */}
      <div
        style={popoverStyle}
        className="fixed z-[75] rounded-xl border border-[#E5EAF2] bg-white p-5 shadow-2xl transition-all duration-200"
      >
        <div className="flex items-center justify-between gap-2">
          <div className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#6558F5]">
            <Sparkles className="h-3.5 w-3.5" />
            <span className="font-mono-tabular">
              Tour {stepIndex + 1} of {TOUR_STEPS.length}
            </span>
          </div>
          <button
            type="button"
            onClick={handleFinish}
            aria-label="Skip walkthrough"
            className="rounded-md p-1 text-[#64748B] hover:bg-slate-100 hover:text-[#182235]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <h3 className="mt-2 font-display text-base font-bold text-[#182235]">
          {currentStep.title}
        </h3>
        <p className="mt-1.5 text-xs leading-relaxed text-[#475569]">
          {currentStep.description}
        </p>

        {/* Step Progress Bars */}
        <div className="mt-4 flex gap-1.5">
          {TOUR_STEPS.map((s, idx) => (
            <div
              key={s.selector}
              className={`h-1 flex-1 rounded-sm transition-colors ${
                idx <= stepIndex ? 'bg-[#6558F5]' : 'bg-[#E5EAF2]'
              }`}
            />
          ))}
        </div>

        <div className="mt-4 flex items-center justify-between gap-2">
          <button
            type="button"
            onClick={handleFinish}
            className="text-xs font-medium text-[#64748B] hover:text-[#182235] whitespace-nowrap"
          >
            Skip Tour
          </button>

          <div className="flex items-center gap-2">
            {stepIndex > 0 && (
              <button
                type="button"
                onClick={() => setStepIndex((i) => Math.max(0, i - 1))}
                className="inline-flex items-center gap-1 rounded-lg border border-[#E5EAF2] px-3 py-1.5 text-xs font-medium text-[#182235] hover:bg-slate-50 whitespace-nowrap"
              >
                <ArrowLeft className="h-3.5 w-3.5" />
                Back
              </button>
            )}
            <button
              type="button"
              onClick={() => {
                if (isLast) {
                  handleFinish();
                } else {
                  setStepIndex((i) => i + 1);
                }
              }}
              className="inline-flex items-center gap-1.5 rounded-lg bg-[#6558F5] px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-[#5446E6] whitespace-nowrap"
            >
              {isLast ? (
                <>
                  <Check className="h-3.5 w-3.5" />
                  Finish Tour
                </>
              ) : (
                <>
                  Next
                  <ArrowRight className="h-3.5 w-3.5" />
                </>
              )}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};

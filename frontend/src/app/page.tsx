"use client";

import { useAgreementWorkspace } from "@/hooks/use-agreement-workspace";

import { AppShell } from "@/components/layout/app-shell";
import { AgreementWorkspace } from "@/components/agreements/agreement-workspace";
import { CreateAgreement } from "@/components/agreements/create-agreement";
import { Badge, type BadgeTone } from "@/components/ui/badge";
import { buttonStyles } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { EmptyState } from "@/components/ui/empty-state";
import {
  ActivityIcon,
  AgreementsIcon,
  CheckCircleIcon,
  ClockIcon,
  ShieldIcon,
} from "@/components/ui/icons";
import { PageHeading } from "@/components/ui/page-heading";
import { SectionHeading } from "@/components/ui/section-heading";

type SummaryCard = {
  label: string;
  value: string;
  detail: string;
  icon: typeof ShieldIcon;
  tone: BadgeTone;
};


const summaryCards: SummaryCard[] = [
  {
    label: "Protected in escrow",
    value: "12,450.00 XLM",
    detail: "Across 3 sample agreements",
    icon: ShieldIcon,
    tone: "success",
  },
  {
    label: "Active agreements",
    value: "3",
    detail: "Illustrative workspace total",
    icon: AgreementsIcon,
    tone: "info",
  },
  {
    label: "Awaiting review",
    value: "2",
    detail: "Sample milestones ready for review",
    icon: ClockIcon,
    tone: "warning",
  },
  {
    label: "Released to date",
    value: "8,200.00 XLM",
    detail: "Across 5 sample milestones",
    icon: CheckCircleIcon,
    tone: "neutral",
  },
];

const summaryToneStyles: Record<BadgeTone, string> = {
  neutral: "border-line bg-canvas text-ink-muted",
  success: "border-emerald-border bg-emerald-soft text-emerald",
  warning: "border-amber-border bg-amber-soft text-amber",
  info: "border-cobalt-border bg-cobalt-soft text-cobalt",
  danger: "border-danger-border bg-danger-soft text-danger",
};


const milestoneStatuses: Array<{ label: string; tone: BadgeTone }> = [
  { label: "Pending", tone: "neutral" },
  { label: "Submitted", tone: "warning" },
  { label: "Revision requested", tone: "info" },
  { label: "Released", tone: "success" },
  { label: "Disputed", tone: "danger" },
  { label: "Refunded", tone: "neutral" },
  { label: "Split", tone: "info" },
];

export default function Home() {
  const workspace = useAgreementWorkspace();
  return (
    <AppShell>
      <div className="space-y-12">
        <section
          id="overview"
          className="scroll-mt-32 space-y-8 lg:scroll-mt-8"
        >
          <PageHeading
            eyebrow="Design system preview"
            title="Overview"
            description="Milestone-based payments, protected by agreement. This sample workspace previews the shared layout, cards, status styles, and controls."
            actions={<Badge tone="warning">Illustrative sample data</Badge>}
          />

          <div className="flex items-start gap-3 rounded-card border border-amber-border bg-amber-soft p-4 sm:p-5">
            <span className="flex size-9 shrink-0 items-center justify-center rounded-full bg-surface text-amber">
              <ShieldIcon className="size-4" />
            </span>
            <div>
              <p className="text-sm font-semibold text-ink">Preview only</p>
              <p className="mt-1 text-sm leading-6 text-ink-muted">
                All names, amounts, dates, and statuses on this page are
                illustrative sample data. No wallet is connected, and no
                contract data is loaded.
              </p>
            </div>
          </div>

          <div>
            <h2 id="summary-heading" className="sr-only">
              Sample payment summary
            </h2>
            <div
              aria-labelledby="summary-heading"
              className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4"
            >
              {summaryCards.map((card) => {
                const Icon = card.icon;

                return (
                  <Card key={card.label} className="h-full">
                    <CardContent className="flex h-full flex-col justify-between gap-5">
                      <div className="flex items-start justify-between gap-3">
                        <p className="text-sm font-medium text-ink-muted">
                          {card.label}
                        </p>
                        <span
                          className={`flex size-9 shrink-0 items-center justify-center rounded-full border ${summaryToneStyles[card.tone]}`}
                        >
                          <Icon className="size-4" />
                        </span>
                      </div>
                      <div>
                        <p className="font-display text-3xl leading-none tracking-[-0.02em] text-ink">
                          {card.value}
                        </p>
                        <p className="mt-2 text-xs leading-5 text-ink-muted">
                          {card.detail}
                        </p>
                      </div>
                    </CardContent>
                  </Card>
                );
              })}
            </div>
          </div>
        </section>

        <section
          id="agreements"
          className="scroll-mt-32 space-y-5 lg:scroll-mt-8"
        >
          <AgreementWorkspace workspace={workspace} />
        </section>

        <section
          id="create-agreement"
          className="scroll-mt-32 space-y-5 lg:scroll-mt-8"
        >
          <SectionHeading
            eyebrow="Create agreement"
            title="Create agreement"
            description="Create a milestone-based escrow agreement on Stellar Testnet."
          />
          <CreateAgreement workspace={workspace} />
        </section>

        <section
          id="activity"
          className="scroll-mt-32 space-y-5 lg:scroll-mt-8"
        >
          <SectionHeading
            eyebrow="Activity"
            title="Empty state"
            description="A clear empty state for a workspace with no events yet."
          />
          <EmptyState
            title="No activity yet"
            description="When a sample agreement is funded or a milestone is approved, its activity will appear here. This preview does not load events from a wallet or contract."
            icon={<ActivityIcon className="size-5" />}
            action={
              <a
                href="#agreements"
                className={buttonStyles({ variant: "outline", size: "sm" })}
              >
                View sample agreements
              </a>
            }
          />
        </section>

        <section
          id="settings"
          className="scroll-mt-32 space-y-5 lg:scroll-mt-8"
        >
          <SectionHeading
            eyebrow="Settings"
            title="Status styles"
            description="Reusable milestone status badges with text labels and restrained colour."
            action={<Badge tone="neutral">Design tokens</Badge>}
          />

          <Card>
            <CardHeader>
              <CardTitle>Milestone status badges</CardTitle>
              <CardDescription>
                Each status pairs a label with a small dot, so state is not
                communicated by colour alone.
              </CardDescription>
            </CardHeader>
            <CardContent>
              <div className="flex flex-wrap gap-2.5">
                {milestoneStatuses.map((status) => (
                  <Badge key={status.label} tone={status.tone}>
                    {status.label}
                  </Badge>
                ))}
              </div>
              <p className="mt-5 border-t border-line pt-4 text-xs leading-5 text-ink-muted">
                Emerald marks released or protected funds. Cobalt marks
                informational states. Amber marks work waiting for attention.
                Muted red marks disputes and errors.
              </p>
            </CardContent>
          </Card>
        </section>
      </div>
    </AppShell>
  );
}

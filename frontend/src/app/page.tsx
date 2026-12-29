"use client";

import { useAgreementWorkspace } from "@/hooks/use-agreement-workspace";

import { AppShell } from "@/components/layout/app-shell";
import { AgreementWorkspace } from "@/components/agreements/agreement-workspace";
import { CreateAgreement } from "@/components/agreements/create-agreement";
import { Badge, type BadgeTone } from "@/components/ui/badge";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import {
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
            eyebrow="Milestone escrow on Stellar Testnet"
            title="Overview"
            description="StagePay holds client funds in escrow and releases each milestone payment when the work is approved. This page is a quick tour: the cards below are sample data, and the agreement workspace reads live data from the deployed contract."
            actions={<Badge tone="warning">Sample overview data</Badge>}
          />

          <div className="flex items-start gap-3 rounded-card border border-amber-border bg-amber-soft p-4 sm:p-5">
            <span className="flex size-9 shrink-0 items-center justify-center rounded-full bg-surface text-amber">
              <ShieldIcon className="size-4" />
            </span>
            <div>
              <p className="text-sm font-semibold text-ink">Sample data on this page only</p>
              <p className="mt-1 text-sm leading-6 text-ink-muted">
                The four summary cards below are illustrative sample data. The
                Agreement workspace and Create agreement sections use the live
                Stellar Testnet contract when you open them.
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
          id="how-it-works"
          className="scroll-mt-32 space-y-5 lg:scroll-mt-8"
        >
          <SectionHeading
            eyebrow="How it works"
            title="How StagePay protects a payment"
            description="A short tour of the escrow lifecycle enforced by the Soroban contract."
          />
          <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
            {[
              {
                step: "1",
                title: "Agree and accept",
                detail:
                  "The client creates an agreement with milestones, amounts, and deadlines. The freelancer accepts it.",
              },
              {
                step: "2",
                title: "Fund escrow",
                detail:
                  "The client deposits XLM into the contract. Funds stay locked until a milestone is approved or refunded.",
              },
              {
                step: "3",
                title: "Submit and review",
                detail:
                  "The freelancer submits a work hash. The client approves, or asks for a revision up to 3 times.",
              },
              {
                step: "4",
                title: "Release or resolve",
                detail:
                  "Approval releases the milestone payment. Auto-release, refunds, cancellation, and disputes have defined rules.",
              },
            ].map((item) => (
              <Card key={item.step} className="h-full">
                <CardContent className="space-y-2">
                  <p className="text-xs font-semibold uppercase tracking-[0.16em] text-emerald">
                    Step {item.step}
                  </p>
                  <p className="text-sm font-semibold text-ink">{item.title}</p>
                  <p className="text-xs leading-5 text-ink-muted">{item.detail}</p>
                </CardContent>
              </Card>
            ))}
          </div>
          <p className="text-xs leading-5 text-ink-muted">
            To inspect the verified Testnet run, import Agreement ID{" "}
            <span className="font-mono font-semibold text-ink">3</span> in the
            Agreement workspace above. Both milestones were released after one revision on Milestone 1, and
            Agreement #3 is now Completed with 0 XLM remaining in escrow.
          </p>
        </section>

        <section
          id="status-styles"
          className="scroll-mt-32 space-y-5 lg:scroll-mt-8"
        >
          <SectionHeading
            eyebrow="Reference"
            title="Milestone status styles"
            description="Each milestone status pairs a text label with a tone, so state is not communicated by colour alone."
            action={<Badge tone="neutral">Design reference</Badge>}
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

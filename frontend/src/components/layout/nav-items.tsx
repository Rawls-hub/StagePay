import type { ComponentType } from "react";
import {
  ActivityIcon,
  AgreementsIcon,
  CreateIcon,
  OverviewIcon,
  SettingsIcon,
} from "@/components/ui/icons";

export type NavItem = {
  label: string;
  href: string;
  icon: ComponentType<{ className?: string }>;
};

export const navItems: NavItem[] = [
  { label: "Overview", href: "#overview", icon: OverviewIcon },
  { label: "Agreements", href: "#agreements", icon: AgreementsIcon },
  { label: "Create Agreement", href: "#create-agreement", icon: CreateIcon },
  { label: "How it works", href: "#how-it-works", icon: ActivityIcon },
  { label: "Status styles", href: "#status-styles", icon: SettingsIcon },
];

"use client";

import { cn } from "@/lib/utils";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";

const triggerClassName =
  "border-border bg-card text-foreground hover:bg-card-2 data-[size=default]:h-9";
export const inputClassName =
  "h-9 border-border bg-card text-foreground placeholder:text-muted hover:bg-card-2";

type Option = { value: string; label: string };

export function FilterSelect({
  label,
  items,
  value,
  onChange,
  className,
}: {
  label: string;
  items: Option[];
  value: string;
  onChange: (value: string) => void;
  className?: string;
}) {
  return (
    <Select
      items={items}
      value={value}
      onValueChange={(next: string | null) => next && onChange(next)}
    >
      <SelectTrigger
        aria-label={label}
        className={cn(triggerClassName, className)}
      >
        <SelectValue />
      </SelectTrigger>
      <SelectContent className="bg-card text-foreground ring-border">
        {items.map((item) => (
          <SelectItem
            key={item.value}
            value={item.value}
            className="focus:bg-card-2 focus:text-foreground not-data-[variant=destructive]:focus:**:text-foreground"
          >
            {item.label}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

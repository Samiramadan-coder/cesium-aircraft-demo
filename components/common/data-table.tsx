import { cn } from "@/lib/utils";
import {
  Table,
  TableBody,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";

/** Shown for a missing value. */
export const EMPTY = "—";

const surfaceClassName = "rounded-xl bg-card ring-1 ring-foreground/10";

/** "No … yet" card shown instead of an empty list. */
export function EmptyState({ children }: { children: React.ReactNode }) {
  return (
    <p
      className={cn(
        "p-8 text-center text-sm text-foreground-2",
        surfaceClassName,
      )}
    >
      {children}
    </p>
  );
}

export type Column = { key: string; label: string; numeric?: boolean };

/** The card + header row shared by the app's list tables. */
export function DataTable({
  columns,
  children,
}: {
  columns: Column[];
  /** The `<TableRow>`s. */
  children: React.ReactNode;
}) {
  return (
    <div className={cn("overflow-hidden", surfaceClassName)}>
      <Table>
        <TableHeader>
          <TableRow className="border-border hover:bg-transparent">
            {columns.map((column) => (
              <TableHead
                key={column.key}
                className={cn(
                  "text-foreground first:ps-4 last:pe-4",
                  column.numeric && "text-end",
                )}
              >
                {column.label}
              </TableHead>
            ))}
          </TableRow>
        </TableHeader>
        <TableBody>{children}</TableBody>
      </Table>
    </div>
  );
}

export const rowClassName = "border-border hover:bg-card-2/50";

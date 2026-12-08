import { Text, View, type ViewStyle } from "nsh";
import {
  DataTable as BaseDataTable,
  type DataTableCell,
  type DataTableClasses,
  type DataTableColumn,
  type DataTableContextMenu,
  type DataTablePress,
  type DataTableSelection,
  type DataTableSort,
  type DataTableTarget,
} from "nsh/base";
import { colors } from "../theme";

export type {
  DataTableCell,
  DataTableColumn,
  DataTableContextMenu,
  DataTablePress,
  DataTableSelection,
  DataTableSort,
  DataTableTarget,
};

export const dataTableClasses: DataTableClasses = {
  root: "bg-card text-foreground",
  header: "border-b border-line bg-inset text-muted-foreground",
  headerCell: "px-2.5",
  headerContent: "gap-1",
  headerCellSelected: "bg-brand-tint",
  sortIndicator: "rounded text-muted-foreground hover:bg-hover active:bg-hover",
  sortAscending: "text-muted-foreground opacity-60 selected:text-brand selected:opacity-100",
  sortDescending: "text-muted-foreground opacity-60 selected:text-brand selected:opacity-100",
  resizeHandle: "bg-line group-hover:bg-brand group-active:bg-brand",
  row: "border-b border-line/60",
  rowOdd: "bg-inset/45",
  rowHover: "bg-hover",
  rowSelected: "bg-brand-tint",
  rowActive: "bg-hover",
  cell: "px-2.5",
  cellSelected: "border border-brand/50",
  rowHeader: "text-faint",
  fixedEdge: "bg-border",
};

export function DataTable<T = Record<string, unknown>>(props: {
  columns: DataTableColumn[];
  data: T[];
  sort?: DataTableSort | null;
  selection?: DataTableSelection | null;
  loading?: boolean;
  hasMore?: boolean;
  rowHeight?: number;
  headerHeight?: number;
  accessibilityLabel?: string;
  renderCell?: (cell: DataTableCell) => ReturnType<typeof View>;
  empty?: ReturnType<typeof View>;
  onSelectionChange?: (e: { selection: DataTableSelection | null }) => void;
  onRowPress?: (e: DataTablePress) => void;
  onDoublePress?: (e: { target: DataTableTarget }) => void;
  onRowActivate?: (e: { row: number }) => void;
  onSortChange?: (e: { sort: DataTableSort | null }) => void;
  onContextMenu?: (e: DataTableContextMenu) => void;
  onLoadMore?: () => void;
  style?: ViewStyle;
}) {
  return (
    <BaseDataTable
      columns={props.columns}
      data={props.data}
      sort={props.sort}
      selection={props.selection}
      loading={props.loading}
      hasMore={props.hasMore}
      rowHeight={props.rowHeight ?? 34}
      headerHeight={props.headerHeight ?? 32}
      fontSize={13}
      stripe
      rowSelectable
      columnSelectable={false}
      selectOnModifierPress={false}
      accessibilityLabel={props.accessibilityLabel ?? "Files"}
      classes={dataTableClasses}
      style={[{ flex: 1 }, props.style ?? null]}
      loadingView={
        <View class="p-3 items-center justify-center">
          <Text style={{ fontSize: 12, color: colors.muted }}>Loading…</Text>
        </View>
      }
      renderCell={props.renderCell}
      empty={props.empty}
      onSelectionChange={props.onSelectionChange}
      onRowPress={props.onRowPress}
      onDoublePress={props.onDoublePress}
      onRowActivate={props.onRowActivate}
      onSortChange={props.onSortChange}
      onContextMenu={props.onContextMenu}
      onLoadMore={props.onLoadMore}
    />
  );
}

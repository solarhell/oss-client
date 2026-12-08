import { signal, Text, View, Scroll } from "nsh";
import { colors, radius } from "../theme";
import {
  ALL_ICON_NAMES,
  Badge,
  Button,
  Checkbox,
  DataTable,
  Dialog,
  EmptyState,
  Field,
  Icon,
  IconButton,
  Input,
  Kbd,
  Popover,
  ProgressBar,
  SearchInput,
  Segmented,
  Select,
  Slider,
  Switch,
  toast,
  UnderlineTabs,
} from "../ui";

/** Self-contained verification gallery exercising every `src/ui/` primitive across interactive states. */
export function UiGalleryModal(props: { open: boolean; onClose: () => void }) {
  const inputText = signal("oss://production-assets/2026/");
  const search = signal("");
  const selectedRegion = signal<string | null>("oss-cn-hangzhou");
  const sw = signal(true);
  const chk = signal(true);
  const seg = signal("table");
  const tab = signal("overview");
  const minKb = signal<number | [number, number]>(32);
  const popOpen = signal(false);

  return (
    <Dialog
      open={props.open}
      onClose={props.onClose}
      width={720}
      maxHeight={620}
      title="UI Design System Gallery"
      subtitle="Verified tokens, alignment spines, finishes, and focus/press states"
      footer={<Button variant="primary" label="Done" onPress={props.onClose} />}
    >
      <Scroll style={{ maxHeight: 460 }}>
        <View style={{ gap: 16 }}>
          <View class="rounded-(--radius-card) border border-line bg-inset p-3" style={{ gap: 8, borderRadius: radius.inset }}>
            <Text style={{ fontSize: 12, fontWeight: "600", color: colors.muted }}>
              {`LUCIDE VECTOR ICONS (${ALL_ICON_NAMES.length})`}
            </Text>
            <View class="flex-row flex-wrap items-center gap-2">
              {ALL_ICON_NAMES.map((iconName) => (
                <View
                  class="items-center justify-center rounded-[5px] border border-line bg-card"
                  style={{ width: 28, height: 28 }}
                >
                  <Icon name={iconName} size={15} tint={colors.text} />
                </View>
              ))}
            </View>
          </View>

          <View class="rounded-(--radius-card) border border-line bg-inset p-3" style={{ gap: 10, borderRadius: radius.inset }}>
            <Text style={{ fontSize: 12, fontWeight: "600", color: colors.muted }}>BUTTONS & BADGES</Text>
            <View class="flex-row flex-wrap items-center gap-2">
              <Button variant="primary" icon="upload" label="Upload" onPress={() => toast.success("Primary action pressed")} />
              <Button variant="secondary" icon="sync" label="Sync" onPress={() => toast.info("Sync triggered")} />
              <Button variant="ghost" icon="refresh" label="Refresh" onPress={() => toast.warn("Warning toast sample")} />
              <Button variant="danger" icon="trash" label="Delete" onPress={() => toast.error("Destructive toast sample")} />
              <IconButton icon="settings" ariaLabel="Settings" variant="secondary" />
              <Badge label="OSS4" tone="accent" mono />
              <Badge label="Connected" tone="up" />
              <Badge label="Archive" tone="warn" />
              <Badge label="Failed" tone="danger" />
              <Kbd label="⌘K" />
            </View>
          </View>

          <View class="rounded-(--radius-card) border border-line bg-inset p-3" style={{ gap: 10, borderRadius: radius.inset }}>
            <Text style={{ fontSize: 12, fontWeight: "600", color: colors.muted }}>FORM CONTROLS</Text>
            <View class="flex-row gap-3">
              <Field label="Prefix Path" required style={{ flex: 1 }}>
                <Input value={inputText()} onChangeText={inputText.set} mono />
              </Field>
              <Field label="Filter Query" style={{ flex: 1 }}>
                <SearchInput value={search()} onChangeText={search.set} placeholder="Search object key..." />
              </Field>
            </View>
            <View class="flex-row items-center justify-between gap-3">
              <View style={{ width: 220 }}>
                <Select
                  items={[
                    { value: "oss-cn-hangzhou", title: "Hangzhou (oss-cn-hangzhou)" },
                    { value: "oss-cn-shanghai", title: "Shanghai (oss-cn-shanghai)" },
                    { value: "auto", title: "Cloudflare R2 (auto)" },
                  ]}
                  value={selectedRegion()}
                  onChange={selectedRegion.set}
                />
              </View>
              <Switch checked={sw()} onChange={sw.set} label="Overwrite duplicates" />
              <Checkbox checked={chk()} onChange={chk.set} label="CRC64 Check" />
            </View>
            <View class="flex-row items-center gap-3">
              <Slider
                value={minKb()}
                min={0}
                max={1024}
                step={16}
                onChange={minKb.set}
                label={`${minKb()} KB`}
                style={{ flex: 1 }}
              />
              <Segmented
                options={[
                  { id: "table", label: "Table", icon: "table" },
                  { id: "grid", label: "Grid", icon: "grid" },
                ]}
                value={seg()}
                onChange={seg.set}
              />
              <Popover
                open={popOpen()}
                onOpenChange={popOpen.set}
                trigger={<Button variant="secondary" label="Popover" selected={popOpen()} />}
              >
                <Text style={{ fontSize: 12, color: colors.text }}>Popover card anchored to trigger.</Text>
              </Popover>
            </View>
          </View>

          <View style={{ gap: 8 }}>
            <UnderlineTabs
              options={[
                { id: "overview", label: "Overview", badge: 4 },
                { id: "queue", label: "Progress" },
                { id: "empty", label: "Empty" },
              ]}
              value={tab()}
              onChange={tab.set}
            />
            {tab() === "overview" ? (
              <View style={{ height: 140 }}>
                <DataTable
                  columns={[
                    { key: "name", title: "Name", width: 240 },
                    { key: "size", title: "Size", width: 100 },
                    { key: "modified", title: "Modified", width: 140 },
                  ]}
                  data={[
                    { name: "architecture.pdf", size: "2.4 MB", modified: "2026-12-07 14:20" },
                    { name: "hero-banner@2x.png", size: "842 KB", modified: "2026-12-07 11:05" },
                  ]}
                />
              </View>
            ) : tab() === "queue" ? (
              <View style={{ gap: 6, padding: 8 }}>
                <ProgressBar value={68} tone="accent" />
                <ProgressBar value={100} tone="up" />
              </View>
            ) : (
              <EmptyState icon="bucket" title="No buckets matching query" hint="Sample empty state block" />
            )}
          </View>
        </View>
      </Scroll>
    </Dialog>
  );
}

import { Text, View } from "nsh";
import { Command as BaseCommand, type CommandItem } from "nsh/base";
import { t } from "nsh/i18n";
import { colors } from "../theme";
import { Icon, type IconName } from "./Icon";
import { Kbd } from "./Overlay";

export type CommandPaletteItem = CommandItem & {
  icon?: IconName;
  detail?: string;
};

export function CommandPalette(props: {
  items: CommandPaletteItem[];
  query?: string;
  onQueryChange?: (q: string) => void;
  onSelect: (id: string) => void;
  onCancel: () => void;
  iconById?: (id: string) => IconName | undefined;
  detailById?: (id: string) => string | undefined;
}) {
  return (
    <BaseCommand
      items={props.items}
      query={props.query}
      onQueryChange={(e) => props.onQueryChange?.(e.query)}
      onSelect={(e) => props.onSelect(e.id)}
      onCancel={props.onCancel}
      autoFocus
      placeholder={t("command.placeholder")}
      accessibilityLabel="Command Palette"
      searchPrefix={<Icon name="search" size={15} tint={colors.muted} />}
      searchSuffix={<Kbd label="ESC" />}
      searchBarClass="flex-row items-center gap-2 border-b border-line px-3"
      searchClass="flex-1 h-11 text-[13px] text-foreground placeholder:text-faint"
      listClass="p-1.5 max-h-[380px]"
      groupClass="px-2 pt-2 pb-1"
      separatorClass="my-1 h-px bg-line"
      itemClass="group rounded-[6px] border border-transparent hover:bg-hover focus:border-brand/30 focus:bg-brand-tint active:opacity-80"
      empty={
        <Text style={{ paddingVertical: 24, textAlign: "center", fontSize: 13, color: colors.muted }}>
          {t("command.empty")}
        </Text>
      }
      renderGroup={(group) => (
        <Text style={{ fontSize: 11, fontWeight: "600", letterSpacing: 0.5, color: colors.faint }}>
          {group.heading.toUpperCase()}
        </Text>
      )}
      renderItem={(entry) => {
        const iconName = props.iconById?.(entry.id) ?? "command";
        const detail = props.detailById?.(entry.id);
        return (
          <View
            class="flex-row items-center gap-2.5 px-2.5"
            style={{ height: detail ? 40 : 32 }}
          >
            <Icon name={iconName} size={15} tint={colors.muted} />
            <View style={{ flex: 1, minWidth: 0, gap: 1 }}>
              <Text style={{ fontSize: 13, color: colors.text, numberOfLines: 1 }}>
                {entry.label}
              </Text>
              {detail ? (
                <Text style={{ fontSize: 11, color: colors.muted, numberOfLines: 1 }}>{detail}</Text>
              ) : null}
            </View>
            {entry.shortcutLabel ? <Kbd label={entry.shortcutLabel} /> : null}
            {entry.checked ? <Icon name="check" size={14} tint={colors.accent} /> : null}
          </View>
        );
      }}
    />
  );
}

import { Text, View, type ViewStyle } from "nsh";
import { Tab, Tabs as BaseTabs } from "nsh/base";
import { colors, finish, focusRing, hovered, radius } from "../theme";
import { Icon, type IconName } from "./Icon";

export interface TabOption {
  id: string;
  label: string;
  icon?: IconName;
  badge?: string | number;
}

export function Segmented(props: {
  options: TabOption[];
  value: string;
  onChange: (id: string) => void;
  accessibilityLabel?: string;
  style?: ViewStyle;
}) {
  return (
    <BaseTabs
      orientation="horizontal"
      accessibilityLabel={props.accessibilityLabel}
      class="flex-row items-center rounded-(--radius-control) border border-border bg-inset p-[2px]"
      style={[{ borderRadius: radius.control, ...finish.inset }, props.style ?? null]}
      indicatorClass="inset-y-[2px] rounded-[5px]"
      indicatorStyle={{ borderWidth: 1, ...finish.thumb }}
    >
      <Each of={props.options} key={(o) => o.id}>
        {(opt) => {
          const active = () => opt().id === props.value;
          return (
            <Tab
              selected={active()}
              onPress={() => props.onChange(opt().id)}
              class="flex-row items-center gap-1.5 rounded-[5px] px-2.5 cursor-pointer"
              style={{ height: 24 }}
              hoverStyle={active() ? undefined : hovered()}
              focusVisibleStyle={focusRing()}
            >
              {opt().icon ? (
                <Icon name={opt().icon!} size={13} tint={active() ? colors.text : colors.muted} />
              ) : null}
              <Text
                style={{
                  fontSize: 12,
                  fontWeight: active() ? "500" : "400",
                  color: active() ? colors.text : colors.muted,
                  numberOfLines: 1,
                }}
              >
                {opt().label}
              </Text>
              {opt().badge !== undefined ? (
                <Text style={{ fontSize: 11, color: colors.faint, fontVariant: ["tabular-nums"] }}>
                  {String(opt().badge)}
                </Text>
              ) : null}
            </Tab>
          );
        }}
      </Each>
    </BaseTabs>
  );
}

export function UnderlineTabs(props: {
  options: TabOption[];
  value: string;
  onChange: (id: string) => void;
  accessibilityLabel?: string;
  style?: ViewStyle;
}) {
  return (
    <BaseTabs
      orientation="horizontal"
      accessibilityLabel={props.accessibilityLabel}
      class="flex-row items-center gap-1 border-b border-line"
      style={props.style}
      indicatorClass="bottom-0 h-[2px] bg-brand rounded-full"
    >
      <Each of={props.options} key={(o) => o.id}>
        {(opt) => {
          const active = () => opt().id === props.value;
          return (
            <Tab
              selected={active()}
              onPress={() => props.onChange(opt().id)}
              class="flex-row items-center gap-1.5 px-3 py-1.5 cursor-pointer"
              focusVisibleStyle={focusRing()}
            >
              {opt().icon ? (
                <Icon name={opt().icon!} size={13} tint={active() ? colors.accent : colors.muted} />
              ) : null}
              <Text
                style={{
                  fontSize: 12,
                  fontWeight: active() ? "600" : "400",
                  color: active() ? colors.text : colors.muted,
                }}
              >
                {opt().label}
              </Text>
              {opt().badge !== undefined ? (
                <Text style={{ fontSize: 11, color: colors.faint, fontVariant: ["tabular-nums"] }}>
                  {String(opt().badge)}
                </Text>
              ) : null}
            </Tab>
          );
        }}
      </Each>
    </BaseTabs>
  );
}

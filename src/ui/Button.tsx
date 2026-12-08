import { Text, View, type JSX, type ViewStyle } from "nsh";
import { Button as BaseButton, Tooltip } from "nsh/base";
import { alpha, colors, finish, focusRing, hovered, pressSink, radius } from "../theme";
import { Icon, type IconName } from "./Icon";

export type ButtonVariant = "primary" | "secondary" | "ghost" | "danger";
export type ButtonSize = "xs" | "sm" | "md";

export function Button(props: {
  variant?: ButtonVariant;
  size?: ButtonSize;
  disabled?: boolean;
  busy?: boolean;
  selected?: boolean;
  icon?: IconName;
  label?: string;
  accessibilityLabel?: string;
  tooltip?: string;
  onPress?: () => void;
  style?: ViewStyle;
  testID?: string;
  children?: JSX.Element;
}) {
  const height = () => (props.size === "xs" ? 24 : props.size === "md" ? 32 : 28);
  const padX = () => (props.size === "xs" ? 8 : props.size === "md" ? 14 : 10);
  const variant = () => props.variant ?? "secondary";
  const sink = pressSink(0.985);

  const restStyle = (): ViewStyle => {
    const base: ViewStyle = {
      height: height(),
      paddingHorizontal: padX(),
      borderRadius: radius.control,
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "center",
      gap: 6,
      borderWidth: variant() === "ghost" ? 0 : 1,
      borderColor: "transparent",
    };
    switch (variant()) {
      case "primary":
        return { ...base, ...finish.primary };
      case "danger":
        return { ...base, ...finish.danger };
      case "ghost":
        return { ...base, backgroundColor: "transparent" };
      default:
        return { ...base, ...finish.raised };
    }
  };

  const fg = () => {
    if (variant() === "primary" || variant() === "danger") return colors.onPrimary;
    return colors.text;
  };

  const tipEl = () =>
    props.tooltip ? (
      <Tooltip class="rounded-md border border-border bg-popover px-2 py-1 shadow-sm">
        <Text style={{ fontSize: 12, color: colors.text }}>{props.tooltip}</Text>
      </Tooltip>
    ) : undefined;

  return (
    <BaseButton
      testID={props.testID}
      disabled={props.disabled}
      busy={props.busy}
      selected={props.selected}
      accessibilityLabel={props.accessibilityLabel ?? props.label}
      tooltip={tipEl()}
      onPress={props.onPress}
      class={[props.disabled ? "cursor-not-allowed opacity-50" : "cursor-pointer", sink.transitionClass].join(" ")}
      style={[restStyle(), props.style ?? null]}
      hoverStyle={
        variant() === "primary" || variant() === "danger"
          ? { opacity: 0.92 }
          : variant() === "ghost"
            ? hovered()
            : finish.hover
      }
      activeStyle={[
        variant() === "secondary" ? finish.pressed : { opacity: 0.88 },
        sink.activeStyle,
      ]}
      selectedStyle={finish.on}
      focusVisibleStyle={focusRing()}
    >
      {props.icon ? <Icon name={props.icon} size={props.size === "xs" ? 13 : 14} tint={fg()} /> : null}
      {props.label ? (
        <Text
          style={{
            fontSize: props.size === "xs" ? 12 : 13,
            fontWeight: "500",
            color: fg(),
            numberOfLines: 1,
          }}
        >
          {props.label}
        </Text>
      ) : null}
      {props.children}
    </BaseButton>
  );
}

export function IconButton(props: {
  icon: IconName;
  ariaLabel: string;
  tooltip?: string;
  size?: number;
  iconSize?: number;
  variant?: "ghost" | "secondary" | "danger";
  selected?: boolean;
  disabled?: boolean;
  tint?: string;
  onPress?: () => void;
  testID?: string;
  style?: ViewStyle;
}) {
  const box = () => props.size ?? 28;
  const variant = () => props.variant ?? "ghost";
  const sink = pressSink(0.96);

  const restStyle = (): ViewStyle => {
    const base: ViewStyle = {
      width: box(),
      height: box(),
      borderRadius: radius.control,
      alignItems: "center",
      justifyContent: "center",
      borderWidth: variant() === "secondary" ? 1 : 0,
      borderColor: "transparent",
    };
    if (props.selected) return { ...base, ...finish.on, borderWidth: 1 };
    if (variant() === "secondary") return { ...base, ...finish.raised };
    return { ...base, backgroundColor: "transparent" };
  };

  const iconTint = () => {
    if (props.tint) return props.tint;
    if (variant() === "danger") return colors.danger;
    if (props.selected) return colors.text;
    return colors.muted;
  };

  return (
    <BaseButton
      testID={props.testID}
      disabled={props.disabled}
      selected={props.selected}
      accessibilityLabel={props.ariaLabel}
      tooltip={
        props.tooltip || props.ariaLabel ? (
          <Tooltip class="rounded-md border border-border bg-popover px-2 py-1 shadow-sm">
            <Text style={{ fontSize: 12, color: colors.text }}>{props.tooltip ?? props.ariaLabel}</Text>
          </Tooltip>
        ) : undefined
      }
      onPress={props.onPress}
      class={[props.disabled ? "cursor-not-allowed opacity-45" : "cursor-pointer", sink.transitionClass].join(" ")}
      style={[restStyle(), props.style ?? null]}
      hoverStyle={
        variant() === "danger"
          ? { backgroundColor: alpha(colors.danger, 0.12) }
          : variant() === "secondary"
            ? finish.hover
            : hovered()
      }
      activeStyle={sink.activeStyle}
      focusVisibleStyle={focusRing()}
    >
      <Icon name={props.icon} size={props.iconSize ?? 15} tint={iconTint()} />
    </BaseButton>
  );
}

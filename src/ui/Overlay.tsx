import { Text, View, type JSX, type ViewStyle } from "nsh";
import {
  Dialog as BaseDialog,
  Popover as BasePopover,
  Progress as BaseProgress,
  Tooltip as BaseTooltip,
} from "nsh/base";
import { alpha, backdrop, colors, finish, focusRing, hovered, pressSink, radius, toneColor, toneTint, type Tone } from "../theme";
import { Button, IconButton } from "./Button";
import { Icon, type IconName } from "./Icon";

export function Dialog(props: {
  open: boolean;
  onClose: () => void;
  width?: number;
  maxHeight?: number;
  title?: string;
  subtitle?: string;
  accessibilityLabel?: string;
  closeOnBackdropPress?: boolean;
  testID?: string;
  footer?: JSX.Element;
  children?: JSX.Element;
}) {
  return (
    <BaseDialog
      testID={props.testID}
      open={props.open}
      animation="fade"
      closeOnBackdropPress={props.closeOnBackdropPress ?? true}
      closeOnEscape
      accessibilityLabel={props.accessibilityLabel ?? props.title}
      onOpenChange={(e) => {
        if (!e.open) props.onClose();
      }}
      backdropStyle={backdrop()}
      class="rounded-(--radius-card) border border-border bg-card"
      style={{
        alignSelf: "center",
        marginVertical: "auto",
        width: props.width ?? 480,
        maxHeight: props.maxHeight ?? 680,
        borderRadius: radius.card,
        ...finish.menu,
      }}
    >
      <View style={{ padding: 18, gap: 14, flexShrink: 1 }}>
        {props.title ? (
          <View class="flex-row items-start justify-between gap-3">
            <View style={{ flex: 1, gap: 3 }}>
              <Text style={{ fontSize: 16, fontWeight: "600", color: colors.text }}>{props.title}</Text>
              {props.subtitle ? (
                <Text style={{ fontSize: 12, color: colors.muted }}>{props.subtitle}</Text>
              ) : null}
            </View>
            <IconButton icon="close" ariaLabel="Close" size={26} iconSize={14} onPress={props.onClose} />
          </View>
        ) : null}
        {props.children}
        {props.footer ? (
          <View class="flex-row items-center justify-end gap-2 border-t border-line pt-3">
            {props.footer}
          </View>
        ) : null}
      </View>
    </BaseDialog>
  );
}

export function Popover(props: {
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  placement?: "top" | "bottom" | "left" | "right";
  align?: "start" | "center" | "end";
  trigger: JSX.Element;
  children?: JSX.Element;
  width?: number;
}) {
  return (
    <BasePopover
      open={props.open}
      placement={props.placement ?? "bottom"}
      align={props.align ?? "end"}
      offset={6}
      onOpenChange={(e) => props.onOpenChange?.(e.open)}
      popupClass="rounded-(--radius) border border-border bg-popover p-3"
      popupStyle={{
        width: props.width ?? 280,
        borderRadius: radius.inset,
        ...finish.menu,
      }}
      popupStartingClass="opacity-0 scale-97"
      trigger={props.trigger}
    >
      {props.children}
    </BasePopover>
  );
}

export function TooltipBubble(props: { text: string }) {
  return (
    <BaseTooltip class="rounded-md border border-border bg-popover px-2 py-1 shadow-sm">
      <Text style={{ fontSize: 12, color: colors.text }}>{props.text}</Text>
    </BaseTooltip>
  );
}

export function Badge(props: {
  label: string;
  tone?: Tone;
  mono?: boolean;
  style?: ViewStyle;
}) {
  const tone = () => props.tone ?? "neutral";
  return (
    <View
      class="flex-row items-center rounded-[5px] px-1.5"
      style={[
        {
          height: 20,
          backgroundColor: toneTint(tone()),
          borderWidth: 1,
          borderColor: alpha(toneColor(tone()), 0.25),
        },
        props.style ?? null,
      ]}
    >
      <Text
        style={{
          fontSize: 11,
          fontWeight: "500",
          color: toneColor(tone()),
          fontFamily: props.mono ? "monospace" : undefined,
          fontVariant: ["tabular-nums"],
          numberOfLines: 1,
        }}
      >
        {props.label}
      </Text>
    </View>
  );
}

export function Kbd(props: { label: string }) {
  return (
    <View
      class="items-center justify-center rounded-[4px] border border-border px-1.5"
      style={{ height: 20, flexShrink: 0, ...finish.raised }}
    >
      <Text
        style={{
          fontSize: 11,
          fontWeight: "500",
          color: colors.muted,
          fontVariant: ["tabular-nums"],
        }}
      >
        {props.label}
      </Text>
    </View>
  );
}

export function ProgressBar(props: {
  value: number;
  tone?: Tone;
  height?: number;
  indeterminate?: boolean;
}) {
  const pct = () => Math.max(0, Math.min(100, props.value));
  const tone = () => props.tone ?? "accent";
  return (
    <BaseProgress
      value={pct()}
      indeterminate={props.indeterminate}
      trackClass="w-full overflow-hidden rounded-full"
      trackStyle={{
        height: props.height ?? 4,
        backgroundColor: colors.track,
      }}
      indicatorClass="h-full rounded-full transition-all duration-150"
      indicatorStyle={{
        backgroundColor: tone() === "accent" ? colors.primary : toneColor(tone()),
      }}
    />
  );
}

export function EmptyState(props: {
  icon: IconName;
  title: string;
  hint?: string;
  actionLabel?: string;
  onAction?: () => void;
  secondaryLabel?: string;
  onSecondary?: () => void;
}) {
  return (
    <View class="flex-1 items-center justify-center p-8" style={{ gap: 10 }}>
      <View
        class="items-center justify-center rounded-(--radius-card) border border-border bg-inset"
        style={{ width: 48, height: 48, borderRadius: radius.card }}
      >
        <Icon name={props.icon} size={22} tint={colors.muted} />
      </View>
      <Text style={{ fontSize: 15, fontWeight: "600", color: colors.text, textAlign: "center" }}>
        {props.title}
      </Text>
      {props.hint ? (
        <Text
          style={{
            fontSize: 12,
            color: colors.muted,
            textAlign: "center",
            maxWidth: 380,
          }}
        >
          {props.hint}
        </Text>
      ) : null}
      {props.actionLabel || props.secondaryLabel ? (
        <View class="flex-row items-center gap-2 pt-2">
          {props.actionLabel && props.onAction ? (
            <Button variant="primary" size="md" label={props.actionLabel} onPress={props.onAction} />
          ) : null}
          {props.secondaryLabel && props.onSecondary ? (
            <Button variant="secondary" size="md" label={props.secondaryLabel} onPress={props.onSecondary} />
          ) : null}
        </View>
      ) : null}
    </View>
  );
}

export interface BreadcrumbSegment {
  label: string;
  prefix: string;
}

export function Breadcrumb(props: {
  segments: BreadcrumbSegment[];
  onNavigate: (prefix: string) => void;
}) {
  const sink = pressSink(0.98);
  const visibleSegments = () => {
    const segs = props.segments;
    if (segs.length <= 5) return segs;
    return [segs[0], { label: "…", prefix: segs[segs.length - 4].prefix }, ...segs.slice(-3)];
  };

  return (
    <View class="flex-row items-center gap-0.5" style={{ minWidth: 0, flexShrink: 1 }}>
      <Each of={visibleSegments()} key={(s, idx) => `${idx}:${s.prefix}:${s.label}`}>
        {(seg, idx) => {
          const isLast = () => idx() === visibleSegments().length - 1;
          return (
            <View class="flex-row items-center gap-0.5" style={{ flexShrink: 0 }}>
              {idx() > 0 ? <Icon name="chevron-right" size={12} tint={colors.faint} /> : null}
              <View
                role="button"
                onPress={() => props.onNavigate(seg().prefix)}
                class="rounded-[5px] px-1.5 py-0.5 cursor-pointer"
                hoverStyle={hovered()}
                activeStyle={sink.activeStyle}
                focusVisibleStyle={focusRing()}
              >
                <Text
                  style={{
                    fontSize: 13,
                    fontWeight: isLast() ? "600" : "400",
                    color: isLast() ? colors.text : colors.muted,
                    numberOfLines: 1,
                  }}
                >
                  {seg().label}
                </Text>
              </View>
            </View>
          );
        }}
      </Each>
    </View>
  );
}

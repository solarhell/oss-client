import { signal, Text, View, type JSX } from "nsh";
import { Toast as BaseToast, ToastManager, ToastStack } from "nsh/base";
import { alpha, colors, finish, toneColor, type Tone } from "../theme";
import { Icon, type IconName } from "./Icon";

export interface ToastPayload {
  title: string;
  description?: string;
  tone: Tone;
}

const manager = new ToastManager();
const entries = signal(manager.entries());
let timer: ReturnType<typeof setInterval> | null = null;
let paused = false;

function refreshTimer() {
  const list = manager.entries();
  entries.set(list);
  if (list.length > 0 && !timer) {
    timer = setInterval(() => {
      manager.advance(paused);
      const next = manager.entries();
      entries.set(next);
      if (next.length === 0 && timer) {
        clearInterval(timer);
        timer = null;
      }
    }, 80);
  } else if (list.length === 0 && timer) {
    clearInterval(timer);
    timer = null;
  }
}

export const toast = {
  show(title: string, opts?: { description?: string; tone?: Tone; durationMs?: number }) {
    const id = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    manager.push(
      id,
      { title, description: opts?.description, tone: opts?.tone ?? "neutral" } satisfies ToastPayload,
      { timeout: opts?.durationMs ?? 3600 },
    );
    refreshTimer();
  },
  success(title: string, description?: string) {
    this.show(title, { description, tone: "up" });
  },
  error(title: string, description?: string) {
    this.show(title, { description, tone: "danger", durationMs: 5200 });
  },
  info(title: string, description?: string) {
    this.show(title, { description, tone: "info" });
  },
  warn(title: string, description?: string) {
    this.show(title, { description, tone: "warn" });
  },
};

function iconForTone(tone: Tone): IconName {
  switch (tone) {
    case "up":
      return "check";
    case "danger":
      return "warn";
    case "warn":
      return "warn";
    default:
      return "info";
  }
}

export function Toaster(): JSX.Element | null {
  if (entries().length === 0) return null;
  return (
    <View
      style={{
        position: "absolute",
        right: 16,
        bottom: 16,
        zIndex: 90,
        pointerEvents: "box-none",
      }}
    >
      <ToastStack
        placement="bottomRight"
        class="w-[340px]"
        onExpandedChange={(e) => {
          paused = e.expanded;
        }}
        onCancel={() => {
          const all = manager.entries();
          const last = all[all.length - 1];
          if (last) {
            manager.dismiss(last.id);
            refreshTimer();
          }
        }}
      >
        <Each of={entries()} key={(entry) => entry.id}>
          {(entry) => {
            const data = () => entry().value as ToastPayload;
            return (
              <BaseToast
                transitionStatus={entry().status}
                accessibilityLabel={data().title}
                onDismissRequest={() => {
                  manager.dismiss(entry().id);
                  refreshTimer();
                }}
                class="rounded-(--radius) border border-border bg-card px-3 py-2.5"
                style={{
                  borderColor:
                    data().tone === "neutral"
                      ? colors.border
                      : alpha(toneColor(data().tone), 0.35),
                  ...finish.menu,
                }}
                startingClass="opacity-0 translate-y-2"
                endingClass="opacity-0 translate-x-4"
              >
                <View class="flex-row items-start gap-2.5">
                  <View style={{ paddingTop: 1 }}>
                    <Icon name={iconForTone(data().tone)} size={15} tint={toneColor(data().tone)} />
                  </View>
                  <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
                    <Text style={{ fontSize: 13, fontWeight: "500", color: colors.text }}>
                      {data().title}
                    </Text>
                    {data().description ? (
                      <Text style={{ fontSize: 11, color: colors.muted, numberOfLines: 2 }}>
                        {data().description}
                      </Text>
                    ) : null}
                  </View>
                </View>
              </BaseToast>
            );
          }}
        </Each>
      </ToastStack>
    </View>
  );
}

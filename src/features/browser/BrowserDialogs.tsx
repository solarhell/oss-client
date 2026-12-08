import { signal, Text, View } from "nsh";
import { t } from "nsh/i18n";
import {
  activeBucket,
  buckets,
} from "../../stores/buckets";
import {
  createFolderAtPrefix,
  deleteObjectKeys,
  prefix,
  renameOrMoveObject,
} from "../../stores/browser";
import { startUrlFetch } from "../../stores/transfers";
import { colors } from "../../theme";
import { Button, Dialog, Field, Input, Select, toast } from "../../ui";

export function NewFolderDialog(props: { open: boolean; onClose: () => void }) {
  const name = signal("");
  const busy = signal(false);

  const handleSubmit = async () => {
    if (!name().trim()) return;
    busy.set(true);
    try {
      await createFolderAtPrefix(name());
      name.set("");
      props.onClose();
    } catch (err) {
      toast.error(t("browser.newFolder"), String(err));
    } finally {
      busy.set(false);
    }
  };

  return (
    <Dialog
      open={props.open}
      onClose={props.onClose}
      width={400}
      title={t("browser.newFolder")}
      subtitle={`Target: /${prefix()}`}
      footer={
        <>
          <Button variant="ghost" label={t("app.cancel")} onPress={props.onClose} />
          <Button
            variant="primary"
            busy={busy()}
            disabled={!name().trim() || busy()}
            label={t("app.confirm")}
            onPress={() => void handleSubmit()}
          />
        </>
      }
    >
      <Field label={t("browser.folderName")} required>
        <Input
          value={name()}
          onChangeText={name.set}
          onSubmit={() => void handleSubmit()}
          placeholder="assets-2026"
          autoFocus
        />
      </Field>
    </Dialog>
  );
}

export function RenameMoveDialog(props: {
  srcKey: string | null;
  onClose: () => void;
}) {
  const targetBucket = signal<string | null>(activeBucket());
  const targetKey = signal(props.srcKey ?? "");
  const busy = signal(false);

  // Sync key when opened with a new selection
  const curSrc = props.srcKey;
  if (curSrc && targetKey() === "" && curSrc !== "") {
    targetKey.set(curSrc);
  }

  const handleSubmit = async () => {
    if (!props.srcKey || !targetKey().trim()) return;
    busy.set(true);
    try {
      await renameOrMoveObject(props.srcKey, targetKey().trim(), targetBucket() ?? undefined);
      props.onClose();
    } catch (err) {
      toast.error(t("app.rename"), String(err));
    } finally {
      busy.set(false);
    }
  };

  return (
    <Dialog
      open={props.srcKey !== null}
      onClose={props.onClose}
      width={460}
      title={`${t("app.rename")} / ${t("app.move")}`}
      footer={
        <>
          <Button variant="ghost" label={t("app.cancel")} onPress={props.onClose} />
          <Button
            variant="primary"
            busy={busy()}
            disabled={!targetKey().trim() || busy()}
            label={t("app.confirm")}
            onPress={() => void handleSubmit()}
          />
        </>
      }
    >
      <View style={{ gap: 12 }}>
        <Field label={t("browser.targetBucket")}>
          <Select
            items={buckets().map((b) => ({ value: b.name, title: b.name }))}
            value={targetBucket() ?? activeBucket()}
            onChange={targetBucket.set}
          />
        </Field>
        <Field label={t("browser.destKey")} required>
          <Input
            value={targetKey()}
            onChangeText={targetKey.set}
            onSubmit={() => void handleSubmit()}
            mono
            autoFocus
          />
        </Field>
      </View>
    </Dialog>
  );
}

export function UrlFetchDialog(props: { open: boolean; onClose: () => void }) {
  const sourceUrl = signal("");
  const targetKey = signal(prefix());

  const inferFilename = (url: string) => {
    try {
      const cleaned = url.split("?")[0].split("#")[0];
      const seg = cleaned.split("/").filter(Boolean).pop();
      if (seg && (!targetKey() || targetKey() === prefix())) {
        targetKey.set(`${prefix()}${seg}`);
      }
    } catch {
      // ignore
    }
  };

  const handleSubmit = () => {
    const src = sourceUrl().trim();
    const dst = targetKey().trim();
    if (!src || !dst) return;
    void startUrlFetch(src, dst);
    sourceUrl.set("");
    props.onClose();
  };

  return (
    <Dialog
      open={props.open}
      onClose={props.onClose}
      width={480}
      title={t("browser.fetchUrl")}
      subtitle={t("browser.fetchSubtitle")}
      footer={
        <>
          <Button variant="ghost" label={t("app.cancel")} onPress={props.onClose} />
          <Button
            variant="primary"
            disabled={!sourceUrl().trim() || !targetKey().trim()}
            label={t("app.upload")}
            onPress={handleSubmit}
          />
        </>
      }
    >
      <View style={{ gap: 12 }}>
        <Field label={t("browser.remoteUrl")} required>
          <Input
            value={sourceUrl()}
            onChangeText={(v) => {
              sourceUrl.set(v);
              inferFilename(v);
            }}
            mono
            placeholder="https://example.com/archive.tar.gz"
            autoFocus
          />
        </Field>
        <Field label={t("browser.destKey")} required>
          <Input value={targetKey()} onChangeText={targetKey.set} mono placeholder="folder/archive.tar.gz" />
        </Field>
      </View>
    </Dialog>
  );
}

export function DeleteObjectsDialog(props: {
  keys: string[] | null;
  onClose: () => void;
}) {
  const busy = signal(false);

  const handleConfirm = async () => {
    if (!props.keys || props.keys.length === 0) return;
    busy.set(true);
    try {
      await deleteObjectKeys(props.keys);
      props.onClose();
    } catch (err) {
      toast.error(t("app.delete"), String(err));
    } finally {
      busy.set(false);
    }
  };

  return (
    <Dialog
      open={props.keys !== null && props.keys.length > 0}
      onClose={props.onClose}
      width={420}
      title={`${t("app.delete")} (${props.keys?.length ?? 0})`}
      subtitle={t("browser.deleteObjectsSubtitle")}
      footer={
        <>
          <Button variant="ghost" label={t("app.cancel")} onPress={props.onClose} />
          <Button
            variant="danger"
            busy={busy()}
            label={t("app.delete")}
            onPress={() => void handleConfirm()}
          />
        </>
      }
    >
      <Text style={{ fontSize: 12, color: colors.muted, fontFamily: "monospace", numberOfLines: 4 }}>
        {(props.keys ?? []).slice(0, 6).join("\n")}
        {(props.keys?.length ?? 0) > 6 ? `\n… +${props.keys!.length - 6} more` : ""}
      </Text>
    </Dialog>
  );
}

export function UploadConfirmDialog(props: {
  pendingPaths: string[] | null;
  onConfirm: (paths: string[]) => void;
  onClose: () => void;
}) {
  return (
    <Dialog
      open={props.pendingPaths !== null && props.pendingPaths.length > 0}
      onClose={props.onClose}
      width={440}
      title={`${t("app.upload")} (${props.pendingPaths?.length ?? 0})`}
      subtitle={`Destination: ${activeBucket() ?? ""}/${prefix()}`}
      footer={
        <>
          <Button variant="ghost" label={t("app.cancel")} onPress={props.onClose} />
          <Button
            variant="primary"
            label={t("app.upload")}
            onPress={() => {
              if (props.pendingPaths) {
                props.onConfirm(props.pendingPaths);
              }
              props.onClose();
            }}
          />
        </>
      }
    >
      <Text style={{ fontSize: 12, color: colors.muted, fontFamily: "monospace", numberOfLines: 6 }}>
        {(props.pendingPaths ?? []).slice(0, 8).join("\n")}
        {(props.pendingPaths?.length ?? 0) > 8 ? `\n… +${props.pendingPaths!.length - 8} more` : ""}
      </Text>
    </Dialog>
  );
}

import { useState, useEffect, useCallback, useRef } from "react";
import {
	Button,
	Table,
	Modal,
	Drawer,
	Input,
	Space,
	Breadcrumb,
	Dropdown,
	message,
	Empty,
	Spin,
	Tooltip,
	theme,
	Typography,
	Select,
} from "antd";
import type { TableProps } from "antd";
import {
	FolderOutlined,
	FileOutlined,
	CopyOutlined,
	DeleteOutlined,
	ReloadOutlined,
	UploadOutlined,
	FolderAddOutlined,
	InboxOutlined,
	DownloadOutlined,
	MoreOutlined,
	EditOutlined,
	AppstoreOutlined,
	UnorderedListOutlined,
	CheckCircleFilled,
	LockOutlined,
	SendOutlined,
} from "@ant-design/icons";
import { useAppStore } from "../stores/useAppStore";
import { useSetupStore } from "../stores/useSetupStore";
import { rpcRequest } from "../services/rpc-client";
import { formatFileSize, formatDate, isImage } from "../services/utils";
import type { FileItem, BucketInfo } from "../../shared/types";
import { DELIMITER } from "../services/constants";
import { useTransferStore } from "../stores/useTransferStore";

export default function BucketPage() {
	const { selectedBucket, setSelectedBucket, updateBucketInfo, bucketsInfo } = useAppStore();
	const { deleteNoAsk, copyType, showType, update: updateSetup, expiresTime: defaultExpiresTime } = useSetupStore();
	const transfer = useTransferStore();
	const { token } = theme.useToken();

	const bucketPermission =
		bucketsInfo.find((b) => b.name === selectedBucket)?.permission ?? 0;

	const [files, setFiles] = useState<FileItem[]>([]);
	const [loading, setLoading] = useState(false);
	const [folderPath, setFolderPath] = useState("");
	const [marker, setMarker] = useState("");
	const [dragging, setDragging] = useState(false);
	const [uploading, setUploading] = useState(false);
	const [detailFile, setDetailFile] = useState<FileItem | null>(null);
	const [detailUrl, setDetailUrl] = useState("");
	const [selectedRowKeys, setSelectedRowKeys] = useState<React.Key[]>([]);
	const [searchText, setSearchText] = useState("");
	const [newFolderModalOpen, setNewFolderModalOpen] = useState(false);
	const [newFolderName, setNewFolderName] = useState("");
	const [renameFile, setRenameFile] = useState<FileItem | null>(null);
	const [renameNewName, setRenameNewName] = useState("");
	const [uploadProgress, setUploadProgress] = useState({ current: 0, total: 0 });
	const [contextMenu, setContextMenu] = useState<{ x: number; y: number; file: FileItem } | null>(null);
	const [moveFile, setMoveFile] = useState<FileItem | null>(null);
	const [moveTarget, setMoveTarget] = useState("");
	const [thumbUrls, setThumbUrls] = useState<Record<string, string>>({});
	const [expiresTime, setExpiresTime] = useState(defaultExpiresTime);
	const dragCounter = useRef(0);

	const listRef = useRef<HTMLDivElement>(null);
	const markerRef = useRef(marker);
	const loadingRef = useRef(loading);
	const folderPathRef = useRef(folderPath);
	markerRef.current = marker;
	loadingRef.current = loading;
	folderPathRef.current = folderPath;

	const showRefreshToast = useRef(false);

	const loadResources = useCallback(
		async (prefix: string, appendMarker = "") => {
			if (!selectedBucket) return;
			setLoading(true);
			try {
				const result = await rpcRequest.providerGetResources({
					bucket: selectedBucket,
					prefix: prefix || undefined,
					delimiter: DELIMITER,
					limit: 1000,
					marker: appendMarker || undefined,
				});
				if (appendMarker) {
					setFiles((prev) => [...prev, ...result.items]);
				} else {
					setFiles(result.items);
				}
				setMarker(result.marker);
				if (!appendMarker && showRefreshToast.current) {
					message.success("刷新成功");
					showRefreshToast.current = false;
				}
			} catch (e) {
				console.error("Load resources error:", e);
				message.error(
					`加载失败: ${e instanceof Error ? e.message : String(e)}`,
				);
			} finally {
				setLoading(false);
			}
		},
		[selectedBucket],
	);

	useEffect(() => {
		if (!selectedBucket) return;
		setFolderPath("");
		setFiles([]);
		setMarker("");
		setSelectedRowKeys([]);
		setSearchText("");
		(async () => {
			try {
				const bucketInfo = bucketsInfo.find(
					(b) => b.name === selectedBucket,
				)!;
				const permResult =
					await rpcRequest.providerGetBucketPermission({
						bucket: selectedBucket,
						region: bucketInfo.location!,
					});
				updateBucketInfo(selectedBucket, {
					permission: permResult.permission,
				});
				loadResources("");
			} catch (e) {
				console.error("Bucket init error:", e);
				message.error("初始化存储桶失败");
			}
		})();
	}, [selectedBucket, loadResources]);

	const navigateToFolder = (newPath: string) => {
		setFolderPath(newPath);
		setMarker("");
		setFiles([]);
		setSelectedRowKeys([]);
		setSearchText("");
		loadResources(newPath);
	};

	const handleFolderClick = (key: string) => {
		navigateToFolder(key.endsWith(DELIMITER) ? key : key + DELIMITER);
	};

	const goUp = () => {
		if (!folderPath) return;
		const parts = folderPath.split(DELIMITER).filter(Boolean);
		if (parts.length <= 1) {
			navigateToFolder("");
		} else {
			navigateToFolder(
				parts.slice(0, -1).join(DELIMITER) + DELIMITER,
			);
		}
	};

	const goToLevel = (index: number) => {
		if (index < 0) {
			navigateToFolder("");
		} else {
			const parts = folderPath.split(DELIMITER).filter(Boolean);
			navigateToFolder(
				parts.slice(0, index + 1).join(DELIMITER) + DELIMITER,
			);
		}
	};

	const getFileUrl = (file: FileItem, deadline?: number) =>
		rpcRequest.providerGenerateUrl({
			domain: "",
			key: file.key as string,
			permission: bucketPermission,
			deadline: bucketPermission === 1 ? (deadline ?? expiresTime) : undefined,
		});

	const handleCopyUrl = async (file: FileItem) => {
		try {
			const url = await getFileUrl(file);
			if (url) {
				const filename = (file.key as string).split("/").pop() || "";
				let text = url;
				if (copyType === "markdown") {
					text = isImage(filename) ? `![${filename}](${url})` : `[${filename}](${url})`;
				}
				await navigator.clipboard.writeText(text);
				message.success("链接已复制");
			}
		} catch {
			message.error("复制失败");
		}
	};

	const handleRefresh = () => {
		showRefreshToast.current = true;
		setMarker("");
		setSelectedRowKeys([]);
		loadResources(folderPath);
	};

	const doDelete = async (keys: string[]) => {
		const taskIds = keys.map((key) => {
			const filename = key.split("/").pop() || key;
			return transfer.addTask({ type: "delete", filename, key, status: "waiting" });
		});
		transfer.setVisible(true);
		transfer.setActiveTab("delete");
		try {
			taskIds.forEach((id) => transfer.updateTask(id, { status: "active" }));
			await rpcRequest.providerRemoveFiles({
				bucket: selectedBucket,
				keys,
			});
			taskIds.forEach((id) => transfer.updateTask(id, { status: "done" }));
			message.success(keys.length > 1 ? `已删除 ${keys.length} 个文件` : "删除成功");
			setSelectedRowKeys([]);
			handleRefresh();
		} catch (e) {
			console.error("Delete error:", e);
			taskIds.forEach((id) => transfer.updateTask(id, { status: "error", error: e instanceof Error ? e.message : "删除失败" }));
			message.error(`删除失败: ${e instanceof Error ? e.message : String(e)}`);
		}
	};

	const handleDelete = (file: FileItem) => {
		const key = file.key as string;
		if (deleteNoAsk) {
			doDelete([key]);
			return;
		}
		const displayName = getDisplayName(key);
		Modal.confirm({
			title: "确认删除",
			content: `确定要删除「${displayName}」吗？此操作不可恢复。`,
			okText: "删除",
			okType: "danger",
			cancelText: "取消",
			onOk: () => doDelete([key]),
		});
	};

	const handleBatchDelete = () => {
		if (selectedRowKeys.length === 0) return;
		if (deleteNoAsk) {
			doDelete(selectedRowKeys as string[]);
			return;
		}
		Modal.confirm({
			title: "批量删除",
			content: `确定要删除选中的 ${selectedRowKeys.length} 个文件吗？此操作不可恢复。`,
			okText: "删除",
			okType: "danger",
			cancelText: "取消",
			onOk: () => doDelete(selectedRowKeys as string[]),
		});
	};

	const handleDownload = async (file: FileItem) => {
		const filename = (file.key as string).split("/").pop() || "download";
		const taskId = transfer.addTask({ type: "download", filename, key: file.key, status: "waiting" });
		transfer.setVisible(true);
		transfer.setActiveTab("download");
		try {
			transfer.updateTask(taskId, { status: "active" });
			const url = await getFileUrl(file);
			if (!url) throw new Error("无法生成 URL");
			const ok = await rpcRequest.downloadFile({ url, options: { filename, count: 1 } });
			if (ok) transfer.updateTask(taskId, { status: "done" });
			else throw new Error("下载失败");
		} catch (e) {
			transfer.updateTask(taskId, { status: "error", error: e instanceof Error ? e.message : "下载失败" });
		}
	};

	const handleBatchDownload = async () => {
		const filesToDownload = files.filter(
			(f) => selectedRowKeys.includes(f.key) && f.type !== "F",
		);
		if (filesToDownload.length === 0) {
			message.warning("请选择文件（不含文件夹）");
			return;
		}
		transfer.setVisible(true);
		transfer.setActiveTab("download");
		for (const file of filesToDownload) {
			handleDownload(file);
		}
		setSelectedRowKeys([]);
	};

	const handleBatchCopyUrls = async () => {
		const filesToCopy = files.filter(
			(f) => selectedRowKeys.includes(f.key) && f.type !== "F",
		);
		if (filesToCopy.length === 0) {
			message.warning("请选择文件（不含文件夹）");
			return;
		}
		try {
			const urls: string[] = [];
			for (const file of filesToCopy) {
				const url = await getFileUrl(file);
				if (url) {
					const filename = (file.key as string).split("/").pop() || "";
					if (copyType === "markdown") {
						urls.push(isImage(filename) ? `![${filename}](${url})` : `[${filename}](${url})`);
					} else {
						urls.push(url);
					}
				}
			}
			await navigator.clipboard.writeText(urls.join("\n"));
			message.success(`已复制 ${urls.length} 个链接`);
		} catch {
			message.error("复制失败");
		}
	};

	const handleUpload = async () => {
		const paths = await rpcRequest.openFileDialog({
			canChooseFiles: true,
			canChooseDirectory: false,
			allowsMultipleSelection: true,
		});
		if (!paths || paths.length === 0) return;
		const wrapped = await rpcRequest.readDirectory({ paths });
		transfer.setVisible(true);
		transfer.setActiveTab("upload");

		const taskIds = wrapped.map((file) =>
			transfer.addTask({ type: "upload", filename: file.name, key: folderPath + file.relativePath, status: "waiting" }),
		);

		setUploading(true);
		setUploadProgress({ current: 0, total: wrapped.length });
		let failed = 0;
		for (let i = 0; i < wrapped.length; i++) {
			const file = wrapped[i];
			setUploadProgress({ current: i + 1, total: wrapped.length });
			transfer.updateTask(taskIds[i], { status: "active" });
			const key = folderPath + file.relativePath;
			try {
				await rpcRequest.providerUploadFile({
					bucket: selectedBucket,
					key,
					path: file.path,
				});
				transfer.updateTask(taskIds[i], { status: "done" });
			} catch (e) {
				console.error("Upload error:", e);
				failed++;
				transfer.updateTask(taskIds[i], { status: "error", error: e instanceof Error ? e.message : "上传失败" });
			}
		}
		setUploading(false);
		if (failed > 0) {
			message.warning(`上传完成: ${wrapped.length - failed} 成功, ${failed} 失败`);
		} else {
			message.success(`上传完成 (${wrapped.length} 个文件)`);
		}
		handleRefresh();
	};

	const handleCreateFolder = async () => {
		const name = newFolderName.trim();
		if (!name) {
			message.warning("请输入目录名称");
			return;
		}
		const key = folderPath + name + DELIMITER;
		try {
			await rpcRequest.uploadFileContent({
				bucket: selectedBucket,
				key,
				base64: "",
			});
			message.success("目录创建成功");
			setNewFolderModalOpen(false);
			setNewFolderName("");
			handleRefresh();
		} catch (e) {
			console.error("Create folder error:", e);
			message.error("创建目录失败");
		}
	};

	const openRename = (file: FileItem) => {
		const name = (file.key as string).split("/").pop() || "";
		setRenameFile(file);
		setRenameNewName(name);
	};

	const handleRename = async () => {
		if (!renameFile || !renameNewName.trim()) return;
		const oldKey = renameFile.key as string;
		const newKey = folderPath + renameNewName.trim();
		if (oldKey === newKey) {
			setRenameFile(null);
			return;
		}
		try {
			await rpcRequest.providerRenameFile({
				bucket: selectedBucket,
				items: [{ key: newKey, _key: oldKey }],
			});
			message.success("重命名成功");
			setRenameFile(null);
			handleRefresh();
		} catch (e) {
			console.error("Rename error:", e);
			message.error(`重命名失败: ${e instanceof Error ? e.message : String(e)}`);
		}
	};

	const openMove = (file: FileItem) => {
		setMoveFile(file);
		setMoveTarget(folderPath);
	};

	const handleMove = async () => {
		if (!moveFile) return;
		const oldKey = moveFile.key as string;
		const filename = oldKey.split("/").pop() || "";
		const target = moveTarget.endsWith(DELIMITER) || moveTarget === "" ? moveTarget : moveTarget + DELIMITER;
		const newKey = target + filename;
		if (oldKey === newKey) {
			setMoveFile(null);
			return;
		}
		try {
			await rpcRequest.providerRenameFile({
				bucket: selectedBucket,
				items: [{ key: newKey, _key: oldKey }],
			});
			message.success("移动成功");
			setMoveFile(null);
			handleRefresh();
		} catch (e) {
			console.error("Move error:", e);
			message.error(`移动失败: ${e instanceof Error ? e.message : String(e)}`);
		}
	};

	// Drag & drop upload
	const handleDragEnter = (e: React.DragEvent) => {
		e.preventDefault();
		e.stopPropagation();
		dragCounter.current++;
		if (e.dataTransfer.types.includes("Files")) {
			setDragging(true);
		}
	};

	const handleDragLeave = (e: React.DragEvent) => {
		e.preventDefault();
		e.stopPropagation();
		dragCounter.current--;
		if (dragCounter.current === 0) {
			setDragging(false);
		}
	};

	const handleDragOver = (e: React.DragEvent) => {
		e.preventDefault();
		e.stopPropagation();
	};

	const readFileAsBase64 = (file: File): Promise<string> => {
		return new Promise((resolve, reject) => {
			const reader = new FileReader();
			reader.onload = () => {
				const result = reader.result as string;
				resolve(result.split(",")[1]);
			};
			reader.onerror = reject;
			reader.readAsDataURL(file);
		});
	};

	const collectDropEntries = async (dataTransfer: DataTransfer): Promise<{ file: File; relativePath: string }[]> => {
		const items = Array.from(dataTransfer.items);
		const entries = items.map((item) => item.webkitGetAsEntry?.()).filter(Boolean) as FileSystemEntry[];

		const result: { file: File; relativePath: string }[] = [];

		const readEntry = async (entry: FileSystemEntry, path: string): Promise<void> => {
			if (entry.isFile) {
				const file = await new Promise<File>((resolve, reject) =>
					(entry as FileSystemFileEntry).file(resolve, reject),
				);
				result.push({ file, relativePath: path + file.name });
			} else if (entry.isDirectory) {
				const dirReader = (entry as FileSystemDirectoryEntry).createReader();
				const subEntries = await new Promise<FileSystemEntry[]>((resolve, reject) =>
					dirReader.readEntries(resolve, reject),
				);
				for (const sub of subEntries) {
					await readEntry(sub, path + entry.name + "/");
				}
			}
		};

		if (entries.length > 0) {
			for (const entry of entries) {
				await readEntry(entry, "");
			}
		} else {
			const files = Array.from(dataTransfer.files);
			for (const file of files) {
				result.push({ file, relativePath: file.name });
			}
		}
		return result;
	};

	const handleDrop = async (e: React.DragEvent) => {
		e.preventDefault();
		e.stopPropagation();
		dragCounter.current = 0;
		setDragging(false);

		if (!selectedBucket) return;
		const collected = await collectDropEntries(e.dataTransfer);
		if (collected.length === 0) return;

		transfer.setVisible(true);
		transfer.setActiveTab("upload");

		const taskIds = collected.map(({ relativePath }) =>
			transfer.addTask({ type: "upload", filename: relativePath, key: folderPath + relativePath, status: "waiting" }),
		);

		setUploading(true);
		setUploadProgress({ current: 0, total: collected.length });
		let success = 0;
		let failed = 0;

		for (let i = 0; i < collected.length; i++) {
			const { file, relativePath } = collected[i];
			setUploadProgress({ current: i + 1, total: collected.length });
			transfer.updateTask(taskIds[i], { status: "active" });
			try {
				const base64 = await readFileAsBase64(file);
				const key = folderPath + relativePath;
				const result = await rpcRequest.uploadFileContent({
					bucket: selectedBucket,
					key,
					base64,
				});
				if (result) {
					success++;
					transfer.updateTask(taskIds[i], { status: "done" });
				} else {
					failed++;
					transfer.updateTask(taskIds[i], { status: "error", error: "上传失败" });
				}
			} catch (e) {
				console.error("Drop upload error:", e);
				failed++;
				transfer.updateTask(taskIds[i], { status: "error", error: e instanceof Error ? e.message : "上传失败" });
			}
		}

		setUploading(false);
		if (failed > 0) {
			message.warning(`上传完成: ${success} 成功, ${failed} 失败`);
		} else {
			message.success(`上传完成 (${success} 个文件)`);
		}
		handleRefresh();
	};

	const handleScroll = useCallback(() => {
		const el = listRef.current;
		if (!el) return;
		const { scrollTop, scrollHeight, clientHeight } = el;
		if (
			scrollHeight - scrollTop - clientHeight < 80 &&
			markerRef.current &&
			!loadingRef.current
		) {
			loadResources(folderPathRef.current, markerRef.current);
		}
	}, [loadResources]);

	const getDisplayName = (key: string): string => {
		if (folderPath && key.startsWith(folderPath)) {
			return key.slice(folderPath.length);
		}
		return key;
	};

	const handleSearch = () => {
		if (!searchText.trim()) {
			handleRefresh();
			return;
		}
		const prefix = folderPath + searchText.trim();
		setMarker("");
		setFiles([]);
		loadResources(prefix);
	};

	// Filtered files (client-side search fallback)
	const displayFiles = files;

	// Close context menu on click anywhere
	useEffect(() => {
		const handler = () => setContextMenu(null);
		if (contextMenu) {
			document.addEventListener("click", handler);
			document.addEventListener("contextmenu", handler);
			return () => {
				document.removeEventListener("click", handler);
				document.removeEventListener("contextmenu", handler);
			};
		}
	}, [contextMenu]);

	// Keyboard shortcuts
	useEffect(() => {
		const handler = (e: KeyboardEvent) => {
			// Delete selected files
			if (e.key === "Delete" || e.key === "Backspace") {
				if (selectedRowKeys.length > 0 && !(e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement)) {
					e.preventDefault();
					handleBatchDelete();
				}
			}
			// Enter to open folder or file detail
			if (e.key === "Enter" && !(e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement)) {
				if (selectedRowKeys.length === 1) {
					const file = files.find((f) => f.key === selectedRowKeys[0]);
					if (file) {
						if (file.type === "F") handleFolderClick(file.key);
						else openDetail(file);
					}
				}
			}
			// Backspace to go up (when nothing selected and not in input)
			if (e.key === "Backspace" && selectedRowKeys.length === 0 && folderPath && !(e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement)) {
				e.preventDefault();
				goUp();
			}
		};
		document.addEventListener("keydown", handler);
		return () => document.removeEventListener("keydown", handler);
	}, [selectedRowKeys, files, folderPath]);

	// Generate thumbnail URLs for grid view
	useEffect(() => {
		if (showType !== "grid") return;
		const imageFiles = files.filter((f) => f.type !== "F" && isImage(f.key));
		const missing = imageFiles.filter((f) => !thumbUrls[f.key]);
		if (missing.length === 0) return;
		let cancelled = false;
		(async () => {
			const newUrls: Record<string, string> = {};
			for (const file of missing) {
				if (cancelled) break;
				try {
					const url = await getFileUrl(file);
					if (url) newUrls[file.key] = url;
				} catch { /* ignore */ }
			}
			if (!cancelled && Object.keys(newUrls).length > 0) {
				setThumbUrls((prev) => ({ ...prev, ...newUrls }));
			}
		})();
		return () => { cancelled = true; };
	}, [files, showType]);

	const pathParts = folderPath.split(DELIMITER).filter(Boolean);

	// Build breadcrumb items
	const breadcrumbItems = [
		{
			title: (
				<a onClick={() => goToLevel(-1)}>
					{selectedBucket}
				</a>
			),
			key: "root",
		},
		...pathParts.map((part, i) => ({
			title:
				i === pathParts.length - 1 ? (
					part
				) : (
					<a onClick={() => goToLevel(i)}>{part}</a>
				),
			key: String(i),
		})),
	];

	// Table columns
	const columns: TableProps<FileItem>["columns"] = [
		{
			title: "文件名",
			dataIndex: "key",
			key: "name",
			ellipsis: true,
			sorter: (a, b) => {
				const nameA = getDisplayName(a.key);
				const nameB = getDisplayName(b.key);
				return nameA.localeCompare(nameB);
			},
			render: (_: unknown, record: FileItem) => {
				const isFolder = record.type === "F";
				const displayName = getDisplayName(record.key);
				return (
					<div
						style={{
							display: "flex",
							alignItems: "center",
							gap: 8,
						}}
					>
						{isFolder ? (
							<FolderOutlined
								style={{
									color: "#faad14",
									fontSize: 16,
									flexShrink: 0,
								}}
							/>
						) : (
							<FileOutlined
								style={{
									color: token.colorTextQuaternary,
									fontSize: 16,
									flexShrink: 0,
								}}
							/>
						)}
						{isFolder ? (
							<a
								onClick={(e) => {
									e.stopPropagation();
									handleFolderClick(record.key);
								}}
								style={{
									overflow: "hidden",
									textOverflow: "ellipsis",
									whiteSpace: "nowrap",
								}}
							>
								{displayName}
							</a>
						) : (
							<Tooltip
								title={
									displayName.length > 60
										? displayName
										: undefined
								}
							>
								<span
									style={{
										overflow: "hidden",
										textOverflow: "ellipsis",
										whiteSpace: "nowrap",
										color: token.colorText,
									}}
								>
									{displayName}
								</span>
							</Tooltip>
						)}
					</div>
				);
			},
		},
		{
			title: "文件大小",
			dataIndex: "fsize",
			key: "fsize",
			width: 120,
			align: "right" as const,
			sorter: (a, b) => (a.fsize || 0) - (b.fsize || 0),
			render: (_: unknown, record: FileItem) => {
				if (record.type === "F") return <span style={{ color: token.colorTextTertiary }}>—</span>;
				return record.fsize !== undefined
					? formatFileSize(record.fsize)
					: "";
			},
		},
		{
			title: "存储类型",
			key: "storageType",
			width: 100,
			render: (_: unknown, record: FileItem) => {
				if (record.type === "F") return null;
				return (
					<span style={{ color: token.colorTextSecondary }}>
						{record.type === "0" || !record.type
							? "标准存储"
							: record.type === "1"
								? "低频存储"
								: record.type === "2"
									? "归档存储"
									: record.type}
					</span>
				);
			},
		},
		{
			title: "更新时间",
			dataIndex: "putTime",
			key: "putTime",
			width: 180,
			sorter: (a, b) => (a.putTime || 0) - (b.putTime || 0),
			render: (_: unknown, record: FileItem) => {
				if (record.type === "F") return null;
				return record.putTime ? (
					<span style={{ color: token.colorTextSecondary }}>
						{formatDate(record.putTime)}
					</span>
				) : null;
			},
		},
		{
			title: "操作",
			key: "actions",
			width: 160,
			render: (_: unknown, record: FileItem) => {
				const isFolder = record.type === "F";
				if (isFolder) {
					return (
						<Space size={0}>
							<Button
								type="link"
								size="small"
								danger
								onClick={(e) => {
									e.stopPropagation();
									handleDelete(record);
								}}
							>
								删除
							</Button>
						</Space>
					);
				}
				return (
					<Space size={0}>
						<Button
							type="link"
							size="small"
							onClick={(e) => {
								e.stopPropagation();
								openDetail(record);
							}}
						>
							详情
						</Button>
						<Dropdown
							trigger={["click"]}
							menu={{
								items: [
									{
										key: "copy",
										icon: <CopyOutlined />,
										label: "复制链接",
										onClick: () => handleCopyUrl(record),
									},
									{
										key: "download",
										icon: <DownloadOutlined />,
										label: "下载",
										onClick: () => handleDownload(record),
									},
									{
										key: "rename",
										icon: <EditOutlined />,
										label: "重命名",
										onClick: () => openRename(record),
									},
									{
										key: "move",
										icon: <SendOutlined />,
										label: "移动到",
										onClick: () => openMove(record),
									},
									{ type: "divider" },
									{
										key: "delete",
										icon: <DeleteOutlined />,
										label: "删除",
										danger: true,
										onClick: () => handleDelete(record),
									},
								],
							}}
						>
							<Button
								type="link"
								size="small"
								icon={<MoreOutlined />}
								onClick={(e) => e.stopPropagation()}
							/>
						</Dropdown>
					</Space>
				);
			},
		},
	];

	// ---- Open detail with URL fetch ----
	const openDetail = async (file: FileItem) => {
		setDetailFile(file);
		setDetailUrl("");
		setExpiresTime(defaultExpiresTime);
		try {
			const url = await getFileUrl(file);
			setDetailUrl(url || "");
		} catch {
			setDetailUrl("");
		}
	};

	const refreshDetailUrl = async (deadline: number) => {
		if (!detailFile) return;
		setExpiresTime(deadline);
		updateSetup("expiresTime", deadline);
		setDetailUrl("");
		try {
			const url = await getFileUrl(detailFile, deadline);
			setDetailUrl(url || "");
		} catch {
			setDetailUrl("");
		}
	};

	// ---- File detail drawer (OSS-style) ----
	const renderDetailDrawer = () => {
		if (!detailFile) return null;
		const key = detailFile.key as string;
		const fileIsImage = isImage(key);
		const storageTypeLabel =
			detailFile.type === "0" || !detailFile.type
				? "标准存储"
				: detailFile.type === "1"
					? "低频存储"
					: detailFile.type === "2"
						? "归档存储"
						: detailFile.type;

		const labelStyle: React.CSSProperties = {
			width: 80,
			flexShrink: 0,
			color: token.colorTextSecondary,
			fontWeight: 500,
			paddingTop: 4,
		};
		const valueStyle: React.CSSProperties = {
			flex: 1,
			minWidth: 0,
			color: token.colorText,
			wordBreak: "break-all",
		};
		const rowStyle: React.CSSProperties = {
			display: "flex",
			padding: "12px 24px",
			fontSize: 13,
			lineHeight: 1.6,
			borderBottom: `1px solid ${token.colorBorderSecondary}`,
		};

		return (
			<Drawer
				title="详情"
				open={!!detailFile}
				onClose={() => setDetailFile(null)}
				width={560}
				styles={{
					body: { padding: 0 },
				}}
			>
				<div style={{ overflowY: "auto", height: "100%" }}>
					{/* Image preview */}
					{fileIsImage && detailUrl && (
						<div
							style={{
								background: token.colorFillQuaternary,
								display: "flex",
								alignItems: "center",
								justifyContent: "center",
								minHeight: 200,
								maxHeight: 360,
								overflow: "hidden",
							}}
						>
							<img
								src={detailUrl}
								alt={key}
								style={{
									maxWidth: "100%",
									maxHeight: 360,
									objectFit: "contain",
								}}
							/>
						</div>
					)}

					{/* Metadata rows */}
					<div style={rowStyle}>
						<span style={labelStyle}>文件名</span>
						<div style={valueStyle}>
							<span>{key}</span>
							<Button
								type="link"
								size="small"
								onClick={() => {
									navigator.clipboard.writeText(key);
									message.success("已复制");
								}}
								style={{ marginLeft: 8, padding: 0 }}
							>
								复制
							</Button>
						</div>
					</div>

					{detailFile.hash && (
						<div style={rowStyle}>
							<span style={labelStyle}>ETag</span>
							<span
								style={{
									...valueStyle,
									fontFamily: "monospace",
									fontSize: 12,
								}}
							>
								{detailFile.hash}
							</span>
						</div>
					)}

					{/* URL section */}
					{bucketPermission === 1 && (
						<div style={rowStyle}>
							<span style={labelStyle}>链接有效期</span>
							<div style={valueStyle}>
								<Select
									size="small"
									value={expiresTime}
									onChange={(v) => refreshDetailUrl(v)}
									style={{ width: 160 }}
									options={[
										{ label: "5 分钟", value: 300 },
										{ label: "15 分钟", value: 900 },
										{ label: "1 小时", value: 3600 },
										{ label: "6 小时", value: 21600 },
										{ label: "1 天", value: 86400 },
										{ label: "7 天", value: 604800 },
									]}
								/>
							</div>
						</div>
					)}
					<div style={rowStyle}>
						<span style={labelStyle}>URL</span>
						<div style={valueStyle}>
							{detailUrl ? (
								<>
									<div
										style={{
											background: token.colorFillQuaternary,
											border: `1px solid ${token.colorBorder}`,
											borderRadius: 4,
											padding: "8px 12px",
											fontSize: 12,
											wordBreak: "break-all",
											lineHeight: 1.6,
											marginBottom: 8,
										}}
									>
										{detailUrl}
									</div>
									<Space>
										<Button
											type="link"
											size="small"
											style={{ padding: 0 }}
											onClick={() =>
												handleDownload(detailFile)
											}
										>
											下载
										</Button>
										<span style={{ color: token.colorBorder }}>|</span>
										<Button
											type="link"
											size="small"
											style={{ padding: 0 }}
											onClick={() =>
												handleCopyUrl(detailFile)
											}
										>
											复制文件 URL
										</Button>
									</Space>
								</>
							) : (
								<Spin size="small" />
							)}
						</div>
					</div>

					{detailFile.mimeType && (
						<div style={rowStyle}>
							<span style={labelStyle}>类型</span>
							<span style={valueStyle}>
								{detailFile.mimeType}
							</span>
						</div>
					)}

					<div style={rowStyle}>
						<span style={labelStyle}>文件 ACL</span>
						<span style={valueStyle}>
							{bucketPermission === 1
								? "私有"
								: "公开读"}
						</span>
					</div>

					<div style={rowStyle}>
						<span style={labelStyle}>存储类型</span>
						<span style={valueStyle}>{storageTypeLabel}</span>
					</div>

					{detailFile.fsize !== undefined && (
						<div style={rowStyle}>
							<span style={labelStyle}>文件大小</span>
							<span style={valueStyle}>
								{formatFileSize(detailFile.fsize)}(
								{detailFile.fsize.toLocaleString()} Byte)
							</span>
						</div>
					)}

					{detailFile.putTime && (
						<div style={rowStyle}>
							<span style={labelStyle}>修改时间</span>
							<span style={valueStyle}>
								{formatDate(detailFile.putTime)}
							</span>
						</div>
					)}

					{/* Bottom actions */}
					<div
						style={{
							padding: "16px 24px",
							display: "flex",
							gap: 8,
						}}
					>
						<Button
							icon={<DownloadOutlined />}
							onClick={() => handleDownload(detailFile)}
						>
							下载
						</Button>
						<Button
							icon={<CopyOutlined />}
							onClick={() => handleCopyUrl(detailFile)}
						>
							复制链接
						</Button>
						<Button
							danger
							icon={<DeleteOutlined />}
							onClick={() => {
								setDetailFile(null);
								handleDelete(detailFile);
							}}
						>
							删除
						</Button>
					</div>
				</div>
			</Drawer>
		);
	};

	const [createBucketOpen, setCreateBucketOpen] = useState(false);
	const [newBucketForm, setNewBucketForm] = useState({ name: "", region: "oss-cn-hangzhou", storageClass: "Standard", acl: "private" });
	const [bucketCreating, setBucketCreating] = useState(false);
	const { setBucketsInfo } = useAppStore();

	const handleCreateBucket = async () => {
		if (!newBucketForm.name.trim()) { message.warning("请输入 Bucket 名称"); return; }
		setBucketCreating(true);
		try {
			await rpcRequest.providerCreateBucket(newBucketForm);
			message.success("创建成功");
			setCreateBucketOpen(false);
			setNewBucketForm({ name: "", region: "oss-cn-hangzhou", storageClass: "Standard", acl: "private" });
			const buckets = await rpcRequest.providerGetBuckets({});
			setBucketsInfo(buckets);
		} catch (e) {
			message.error(`创建失败: ${e instanceof Error ? e.message : String(e)}`);
		} finally {
			setBucketCreating(false);
		}
	};

	const handleDeleteBucket = (bucket: BucketInfo) => {
		Modal.confirm({
			title: "删除 Bucket",
			content: `确定要删除「${bucket.name}」吗？Bucket 必须为空才能删除，此操作不可恢复。`,
			okText: "删除",
			okType: "danger",
			cancelText: "取消",
			onOk: async () => {
				try {
					await rpcRequest.providerDeleteBucket({ name: bucket.name, region: bucket.location || "" });
					message.success("删除成功");
					const buckets = await rpcRequest.providerGetBuckets({});
					setBucketsInfo(buckets);
				} catch (e) {
					message.error(`删除失败: ${e instanceof Error ? e.message : String(e)}`);
				}
			},
		});
	};

	if (!selectedBucket) {
		const regionOptions = [
			{ label: "华东1（杭州）", value: "oss-cn-hangzhou" },
			{ label: "华东2（上海）", value: "oss-cn-shanghai" },
			{ label: "华北1（青岛）", value: "oss-cn-qingdao" },
			{ label: "华北2（北京）", value: "oss-cn-beijing" },
			{ label: "华北3（张家口）", value: "oss-cn-zhangjiakou" },
			{ label: "华南1（深圳）", value: "oss-cn-shenzhen" },
			{ label: "华南2（河源）", value: "oss-cn-heyuan" },
			{ label: "西南1（成都）", value: "oss-cn-chengdu" },
			{ label: "中国（香港）", value: "oss-cn-hongkong" },
			{ label: "美国西部（硅谷）", value: "oss-us-west-1" },
			{ label: "新加坡", value: "oss-ap-southeast-1" },
			{ label: "日本（东京）", value: "oss-ap-northeast-1" },
		];
		return (
			<div style={{ height: "100%", overflow: "auto", padding: 20 }}>
				<div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: 16 }}>
					<Typography.Title level={5} style={{ margin: 0 }}>Bucket 列表</Typography.Title>
					<Button type="primary" icon={<FolderAddOutlined />} onClick={() => setCreateBucketOpen(true)}>
						创建 Bucket
					</Button>
				</div>
				<Table
					rowKey="name"
					dataSource={bucketsInfo}
					pagination={false}
					size="middle"
					onRow={(record) => ({
						onClick: () => setSelectedBucket(record.name),
						style: { cursor: "pointer" },
					})}
					columns={[
						{
							title: "Bucket 名称",
							dataIndex: "name",
							key: "name",
							render: (name: string, record) => (
								<Space>
									<a>{name}</a>
									{record.permission === 1 && (
										<span style={{ color: "#faad14", fontSize: 12 }}>
											<LockOutlined /> 私有
										</span>
									)}
								</Space>
							),
						},
						{
							title: "地域",
							dataIndex: "location",
							key: "location",
							width: 160,
							render: (loc: string) => loc || "—",
						},
						{
							title: "存储类型",
							dataIndex: "storageClass",
							key: "storageClass",
							width: 120,
							render: (v: string) => {
								const map: Record<string, string> = { Standard: "标准存储", IA: "低频访问", Archive: "归档存储", ColdArchive: "冷归档" };
								return map[v] || v || "—";
							},
						},
						{
							title: "权限",
							dataIndex: "permission",
							key: "permission",
							width: 100,
							render: (p: number) => (p === 1 ? "私有" : "公共读"),
						},
						{
							title: "创建时间",
							dataIndex: "creationDate",
							key: "creationDate",
							width: 180,
							render: (d: string) => d ? new Date(d).toLocaleString("zh-CN") : "—",
						},
						{
							title: "操作",
							key: "actions",
							width: 80,
							render: (_: unknown, record) => (
								<Button
									type="link"
									size="small"
									danger
									onClick={(e) => { e.stopPropagation(); handleDeleteBucket(record); }}
								>
									删除
								</Button>
							),
						},
					]}
				/>
				<Modal
					title="创建 Bucket"
					open={createBucketOpen}
					onOk={handleCreateBucket}
					onCancel={() => setCreateBucketOpen(false)}
					okText="创建"
					cancelText="取消"
					confirmLoading={bucketCreating}
					okButtonProps={{ disabled: !newBucketForm.name.trim() }}
				>
					<div style={{ display: "flex", flexDirection: "column", gap: 16, padding: "8px 0" }}>
						<div>
							<div style={{ marginBottom: 4, fontWeight: 500 }}>Bucket 名称</div>
							<Input
								value={newBucketForm.name}
								onChange={(e) => setNewBucketForm((f) => ({ ...f, name: e.target.value }))}
								placeholder="只允许小写字母、数字和短横线"
								autoFocus
							/>
						</div>
						<div>
							<div style={{ marginBottom: 4, fontWeight: 500 }}>地域</div>
							<Select
								value={newBucketForm.region}
								onChange={(v) => setNewBucketForm((f) => ({ ...f, region: v }))}
								options={regionOptions}
								style={{ width: "100%" }}
							/>
						</div>
						<div>
							<div style={{ marginBottom: 4, fontWeight: 500 }}>存储类型</div>
							<Select
								value={newBucketForm.storageClass}
								onChange={(v) => setNewBucketForm((f) => ({ ...f, storageClass: v }))}
								options={[
									{ label: "标准存储", value: "Standard" },
									{ label: "低频访问", value: "IA" },
									{ label: "归档存储", value: "Archive" },
									{ label: "冷归档", value: "ColdArchive" },
								]}
								style={{ width: "100%" }}
							/>
						</div>
						<div>
							<div style={{ marginBottom: 4, fontWeight: 500 }}>读写权限</div>
							<Select
								value={newBucketForm.acl}
								onChange={(v) => setNewBucketForm((f) => ({ ...f, acl: v }))}
								options={[
									{ label: "私有", value: "private" },
									{ label: "公共读", value: "public-read" },
									{ label: "公共读写", value: "public-read-write" },
								]}
								style={{ width: "100%" }}
							/>
						</div>
					</div>
				</Modal>
			</div>
		);
	}

	return (
		<div
			style={{
				height: "100%",
				display: "flex",
				flexDirection: "column",
				position: "relative",
			}}
			onDragEnter={handleDragEnter}
			onDragLeave={handleDragLeave}
			onDragOver={handleDragOver}
			onDrop={handleDrop}
		>
			{/* Drag overlay */}
			{(dragging || uploading) && (
				<div
					style={{
						position: "absolute",
						inset: 0,
						zIndex: 100,
						background: token.colorPrimaryBg,
						border: `2px dashed ${token.colorPrimary}`,
						borderRadius: 8,
						display: "flex",
						flexDirection: "column",
						alignItems: "center",
						justifyContent: "center",
						pointerEvents: uploading ? "auto" : "none",
					}}
				>
					{uploading ? (
						<>
							<Spin size="large" />
							<span
								style={{
									marginTop: 12,
									color: token.colorPrimary,
									fontSize: 14,
								}}
							>
								上传中 ({uploadProgress.current}/{uploadProgress.total})...
							</span>
						</>
					) : (
						<>
							<InboxOutlined
								style={{
									fontSize: 48,
									color: token.colorPrimary,
								}}
							/>
							<span
								style={{
									marginTop: 8,
									color: token.colorPrimary,
									fontSize: 14,
								}}
							>
								释放文件以上传
							</span>
						</>
					)}
				</div>
			)}

			{/* Header area */}
			<div style={{ padding: "16px 20px 0", flexShrink: 0 }}>
				{/* Title + Breadcrumb */}
				<div style={{ marginBottom: 12 }}>
					<Typography.Title level={5} style={{ margin: 0, marginBottom: 8 }}>
						文件列表
					</Typography.Title>
					<Breadcrumb items={breadcrumbItems} />
				</div>

				{/* Toolbar */}
				<div
					style={{
						display: "flex",
						alignItems: "center",
						justifyContent: "space-between",
						flexWrap: "wrap",
						gap: 8,
						marginBottom: 12,
					}}
				>
					<Space wrap>
						<Button
							type="primary"
							icon={<UploadOutlined />}
							onClick={handleUpload}
						>
							上传文件
						</Button>
						<Button
							icon={<FolderAddOutlined />}
							onClick={() => {
								setNewFolderName("");
								setNewFolderModalOpen(true);
							}}
						>
							新建目录
						</Button>
					</Space>

					<Space>
						<Input.Search
							placeholder="请输入文件名前缀匹配"
							allowClear
							value={searchText}
							onChange={(e) => setSearchText(e.target.value)}
							onSearch={handleSearch}
							style={{ width: 240 }}
						/>
						<Button.Group>
							<Tooltip title="列表视图">
								<Button
									icon={<UnorderedListOutlined />}
									type={showType === "list" ? "primary" : "default"}
									onClick={() => updateSetup("showType", "list")}
								/>
							</Tooltip>
							<Tooltip title="网格视图">
								<Button
									icon={<AppstoreOutlined />}
									type={showType === "grid" ? "primary" : "default"}
									onClick={() => updateSetup("showType", "grid")}
								/>
							</Tooltip>
						</Button.Group>
						<Tooltip title="刷新">
							<Button
								icon={<ReloadOutlined />}
								onClick={handleRefresh}
							/>
						</Tooltip>
					</Space>
				</div>
			</div>

			{/* File list / grid */}
			<div
				ref={listRef}
				onScroll={handleScroll}
				style={{
					flex: 1,
					minHeight: 0,
					overflowY: "auto",
					padding: "0 20px",
				}}
			>
				{showType === "grid" ? (
					<>
						{loading && files.length === 0 ? (
							<div style={{ padding: 48, display: "flex", justifyContent: "center" }}>
								<Spin />
							</div>
						) : displayFiles.length === 0 ? (
							<Empty description="暂无文件" image={Empty.PRESENTED_IMAGE_SIMPLE} style={{ padding: 48 }} />
						) : (
							<div style={{ display: "flex", flexWrap: "wrap", gap: 12, padding: "8px 0" }}>
								{displayFiles.map((file) => {
									const isFolder = file.type === "F";
									const displayName = getDisplayName(file.key);
									const fileIsImage = !isFolder && isImage(file.key);
									const selected = selectedRowKeys.includes(file.key);
									return (
										<div
											key={file.key}
											style={{
												width: 140,
												borderRadius: 8,
												border: `2px solid ${selected ? token.colorPrimary : token.colorBorderSecondary}`,
												background: selected ? token.colorPrimaryBg : token.colorBgContainer,
												cursor: "pointer",
												position: "relative",
												transition: "border-color 0.2s, background 0.2s",
												overflow: "hidden",
											}}
											onClick={(e) => {
												if (e.metaKey || e.ctrlKey) {
													setSelectedRowKeys((prev) =>
														prev.includes(file.key)
															? prev.filter((k) => k !== file.key)
															: [...prev, file.key],
													);
												} else if (isFolder) {
													handleFolderClick(file.key);
												} else {
													openDetail(file);
												}
											}}
											onContextMenu={(e) => {
												e.preventDefault();
												setContextMenu({ x: e.clientX, y: e.clientY, file });
											}}
											onDoubleClick={() => {
												if (isFolder) handleFolderClick(file.key);
											}}
										>
											{/* Selection indicator */}
											{selected && (
												<CheckCircleFilled
													style={{
														position: "absolute",
														top: 6,
														left: 6,
														zIndex: 2,
														fontSize: 18,
														color: token.colorPrimary,
													}}
												/>
											)}
											{/* Thumbnail area */}
											<div
												style={{
													height: 100,
													display: "flex",
													alignItems: "center",
													justifyContent: "center",
													background: token.colorFillQuaternary,
													overflow: "hidden",
												}}
											>
												{isFolder ? (
													<FolderOutlined style={{ fontSize: 40, color: "#faad14" }} />
												) : fileIsImage && thumbUrls[file.key] ? (
													<img
														src={thumbUrls[file.key]}
														alt={displayName}
														style={{ maxWidth: "100%", maxHeight: 100, objectFit: "cover" }}
													/>
												) : (
													<FileOutlined style={{ fontSize: 40, color: token.colorTextQuaternary }} />
												)}
											</div>
											{/* File name */}
											<div
												style={{
													padding: "6px 8px",
													fontSize: 12,
													lineHeight: 1.4,
													overflow: "hidden",
													textOverflow: "ellipsis",
													whiteSpace: "nowrap",
													textAlign: "center",
													color: token.colorText,
												}}
												title={displayName}
											>
												{displayName}
											</div>
										</div>
									);
								})}
							</div>
						)}
					</>
				) : (
					<Table<FileItem>
						rowKey="key"
						columns={columns}
						dataSource={displayFiles}
						loading={loading && files.length === 0}
						pagination={false}
						size="middle"
						rowSelection={{
							selectedRowKeys,
							onChange: (keys) => setSelectedRowKeys(keys),
						}}
						locale={{
							emptyText: (
								<Empty
									description="暂无文件"
									image={Empty.PRESENTED_IMAGE_SIMPLE}
								/>
							),
						}}
						onRow={(record) => ({
							onClick: () => {
								if (record.type === "F") {
									handleFolderClick(record.key);
								}
							},
							onContextMenu: (e) => {
								e.preventDefault();
								setContextMenu({ x: e.clientX, y: e.clientY, file: record });
							},
							style: {
								cursor:
									record.type === "F" ? "pointer" : "default",
							},
						})}
					/>
				)}
				{loading && files.length > 0 && (
					<div
						style={{
							padding: 16,
							display: "flex",
							justifyContent: "center",
						}}
					>
						<Spin size="small" />
					</div>
				)}
			</div>

			{/* Bottom action bar (visible when items selected) */}
			{selectedRowKeys.length > 0 && (
				<div
					style={{
						padding: "8px 20px",
						borderTop: `1px solid ${token.colorBorderSecondary}`,
						display: "flex",
						alignItems: "center",
						gap: 12,
						background: token.colorBgContainer,
						flexShrink: 0,
					}}
				>
					<span style={{ color: token.colorTextSecondary, fontSize: 13 }}>
						已选择 {selectedRowKeys.length} 项
					</span>
					<Button
						size="small"
						icon={<CopyOutlined />}
						onClick={handleBatchCopyUrls}
					>
						复制链接
					</Button>
					<Button
						size="small"
						icon={<DownloadOutlined />}
						onClick={handleBatchDownload}
					>
						批量下载
					</Button>
					<Button
						size="small"
						danger
						icon={<DeleteOutlined />}
						onClick={handleBatchDelete}
					>
						批量删除
					</Button>
					<Button
						size="small"
						onClick={() => setSelectedRowKeys([])}
					>
						取消选择
					</Button>
				</div>
			)}

			{/* File detail drawer */}
			{renderDetailDrawer()}

			{/* New folder modal */}
			<Modal
				title="新建目录"
				open={newFolderModalOpen}
				onOk={handleCreateFolder}
				onCancel={() => setNewFolderModalOpen(false)}
				okText="确定"
				cancelText="取消"
				okButtonProps={{
					disabled: !newFolderName.trim() || newFolderName.length > 254,
				}}
			>
				<div style={{ display: "flex", alignItems: "center", marginBottom: 16 }}>
					<span style={{ flexShrink: 0, width: 56, color: token.colorText }}>
						目录名
					</span>
					<Input
						placeholder="请输入"
						value={newFolderName}
						onChange={(e) => setNewFolderName(e.target.value)}
						onPressEnter={handleCreateFolder}
						autoFocus
						maxLength={254}
						suffix={
							<span style={{ color: token.colorTextTertiary, fontSize: 12 }}>
								{newFolderName.length}/254
							</span>
						}
					/>
				</div>
				<div style={{ marginLeft: 56 }}>
					<div style={{ color: token.colorTextSecondary, fontSize: 13, marginBottom: 4 }}>
						目录命名规范：
					</div>
					<ol style={{
						color: token.colorTextTertiary,
						fontSize: 12,
						paddingLeft: 20,
						margin: 0,
						lineHeight: 2,
					}}>
						<li>请使用符合要求的 UTF-8 字符</li>
						<li><code>/</code> 用于分割路径，可快速创建子目录，但不要以 <code>/</code> 或 <code>\</code> 开头，不要出现连续的 <code>/</code></li>
						<li>不允许出现名为 <code>..</code> 的子目录</li>
						<li>总长度控制在 1~254 个字符</li>
					</ol>
				</div>
			</Modal>

			{/* Rename modal */}
			<Modal
				title="重命名"
				open={!!renameFile}
				onOk={handleRename}
				onCancel={() => setRenameFile(null)}
				okText="确定"
				cancelText="取消"
				okButtonProps={{ disabled: !renameNewName.trim() }}
			>
				<Input
					value={renameNewName}
					onChange={(e) => setRenameNewName(e.target.value)}
					onPressEnter={handleRename}
					autoFocus
					placeholder="请输入新文件名"
				/>
			</Modal>

			{/* Move modal */}
			<Modal
				title="移动到"
				open={!!moveFile}
				onOk={handleMove}
				onCancel={() => setMoveFile(null)}
				okText="移动"
				cancelText="取消"
			>
				<div style={{ marginBottom: 8, color: token.colorTextSecondary, fontSize: 13 }}>
					移动「{moveFile ? (moveFile.key as string).split("/").pop() : ""}」到目录：
				</div>
				<Input
					value={moveTarget}
					onChange={(e) => setMoveTarget(e.target.value)}
					onPressEnter={handleMove}
					autoFocus
					placeholder="目标目录路径，如 images/2024/（留空表示根目录）"
				/>
			</Modal>

			{/* Context menu */}
			{contextMenu && (
				<div
					style={{
						position: "fixed",
						left: contextMenu.x,
						top: contextMenu.y,
						zIndex: 1000,
						background: token.colorBgElevated,
						borderRadius: 8,
						boxShadow: token.boxShadowSecondary,
						padding: "4px 0",
						minWidth: 160,
					}}
				>
					{contextMenu.file.type === "F" ? (
						<>
							<ContextMenuItem icon={<FolderOutlined />} label="打开" onClick={() => { handleFolderClick(contextMenu.file.key); setContextMenu(null); }} />
							<ContextMenuItem icon={<DeleteOutlined />} label="删除" danger onClick={() => { handleDelete(contextMenu.file); setContextMenu(null); }} />
						</>
					) : (
						<>
							<ContextMenuItem icon={<FileOutlined />} label="详情" onClick={() => { openDetail(contextMenu.file); setContextMenu(null); }} />
							<ContextMenuItem icon={<CopyOutlined />} label="复制链接" onClick={() => { handleCopyUrl(contextMenu.file); setContextMenu(null); }} />
							<ContextMenuItem icon={<DownloadOutlined />} label="下载" onClick={() => { handleDownload(contextMenu.file); setContextMenu(null); }} />
							<ContextMenuItem icon={<EditOutlined />} label="重命名" onClick={() => { openRename(contextMenu.file); setContextMenu(null); }} />
							<ContextMenuItem icon={<SendOutlined />} label="移动到" onClick={() => { openMove(contextMenu.file); setContextMenu(null); }} />
							<div style={{ height: 1, background: token.colorBorderSecondary, margin: "4px 0" }} />
							<ContextMenuItem icon={<DeleteOutlined />} label="删除" danger onClick={() => { handleDelete(contextMenu.file); setContextMenu(null); }} />
						</>
					)}
				</div>
			)}
		</div>
	);
}

function ContextMenuItem({ icon, label, danger, onClick }: { icon: React.ReactNode; label: string; danger?: boolean; onClick: () => void }) {
	return (
		<div
			onClick={onClick}
			style={{
				padding: "6px 16px",
				cursor: "pointer",
				display: "flex",
				alignItems: "center",
				fontSize: 13,
				color: danger ? "var(--ant-color-error)" : undefined,
			}}
			onMouseEnter={(e) => {
				(e.currentTarget as HTMLElement).style.background = "var(--ant-color-fill-secondary)";
			}}
			onMouseLeave={(e) => {
				(e.currentTarget as HTMLElement).style.background = "transparent";
			}}
		>
			<span style={{ marginRight: 8, display: "flex", alignItems: "center" }}>{icon}</span>
			{label}
		</div>
	);
}

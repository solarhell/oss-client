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
} from "@ant-design/icons";
import { useAppStore } from "../stores/useAppStore";
import { useSetupStore } from "../stores/useSetupStore";
import { rpcRequest } from "../services/rpc-client";
import { formatFileSize, formatDate, isImage } from "../services/utils";
import type { FileItem } from "../../shared/types";
import { DELIMITER } from "../services/constants";

export default function BucketPage() {
	const { selectedBucket, updateBucketInfo, bucketsInfo } = useAppStore();
	const { expiresTime } = useSetupStore();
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

	const getFileUrl = (file: FileItem) =>
		rpcRequest.providerGenerateUrl({
			domain: "",
			key: file.key as string,
			permission: bucketPermission,
			deadline: bucketPermission === 1 ? expiresTime : undefined,
		});

	const handleCopyUrl = async (file: FileItem) => {
		try {
			const url = await getFileUrl(file);
			if (url) {
				await navigator.clipboard.writeText(url);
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

	const handleDelete = (file: FileItem) => {
		const key = file.key as string;
		const displayName = getDisplayName(key);
		Modal.confirm({
			title: "确认删除",
			content: `确定要删除「${displayName}」吗？此操作不可恢复。`,
			okText: "删除",
			okType: "danger",
			cancelText: "取消",
			onOk: async () => {
				try {
					await rpcRequest.providerRemoveFiles({
						bucket: selectedBucket,
						keys: [key],
					});
					message.success("删除成功");
					handleRefresh();
				} catch (e) {
					console.error("Delete error:", e);
					message.error(
						`删除失败: ${e instanceof Error ? e.message : String(e)}`,
					);
				}
			},
		});
	};

	const handleBatchDelete = () => {
		if (selectedRowKeys.length === 0) return;
		Modal.confirm({
			title: "批量删除",
			content: `确定要删除选中的 ${selectedRowKeys.length} 个文件吗？此操作不可恢复。`,
			okText: "删除",
			okType: "danger",
			cancelText: "取消",
			onOk: async () => {
				try {
					await rpcRequest.providerRemoveFiles({
						bucket: selectedBucket,
						keys: selectedRowKeys as string[],
					});
					message.success(`已删除 ${selectedRowKeys.length} 个文件`);
					setSelectedRowKeys([]);
					handleRefresh();
				} catch (e) {
					console.error("Batch delete error:", e);
					message.error("批量删除失败");
				}
			},
		});
	};

	const handleDownload = async (file: FileItem) => {
		try {
			const url = await getFileUrl(file);
			if (!url) return;
			const filename =
				(file.key as string).split("/").pop() || "download";
			const ok = await rpcRequest.downloadFile({
				url,
				options: { filename, count: 1 },
			});
			if (ok) message.success("下载完成");
			else message.error("下载失败");
		} catch {
			message.error("下载失败");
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
		for (const file of wrapped) {
			const key = folderPath + file.relativePath;
			try {
				await rpcRequest.providerUploadFile({
					bucket: selectedBucket,
					key,
					path: file.path,
				});
			} catch (e) {
				console.error("Upload error:", e);
				message.error(`上传失败: ${file.name}`);
			}
		}
		message.success(`上传完成 (${wrapped.length} 个文件)`);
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

	const handleDrop = async (e: React.DragEvent) => {
		e.preventDefault();
		e.stopPropagation();
		dragCounter.current = 0;
		setDragging(false);

		const droppedFiles = Array.from(e.dataTransfer.files);
		if (droppedFiles.length === 0 || !selectedBucket) return;

		setUploading(true);
		let success = 0;
		let failed = 0;

		for (const file of droppedFiles) {
			try {
				const base64 = await readFileAsBase64(file);
				const key = folderPath + file.name;
				const result = await rpcRequest.uploadFileContent({
					bucket: selectedBucket,
					key,
					base64,
				});
				if (result) success++;
				else failed++;
			} catch (e) {
				console.error("Drop upload error:", e);
				failed++;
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
										onClick: () =>
											handleCopyUrl(record),
									},
									{
										key: "download",
										icon: <DownloadOutlined />,
										label: "下载",
										onClick: () =>
											handleDownload(record),
									},
									{ type: "divider" },
									{
										key: "delete",
										icon: <DeleteOutlined />,
										label: "删除",
										danger: true,
										onClick: () =>
											handleDelete(record),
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
		try {
			const url = await getFileUrl(file);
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

	if (!selectedBucket) {
		return (
			<div
				style={{
					height: "100%",
					display: "flex",
					alignItems: "center",
					justifyContent: "center",
				}}
			>
				<Empty description="请选择存储桶" />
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
								上传中...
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
						<Tooltip title="刷新">
							<Button
								icon={<ReloadOutlined />}
								onClick={handleRefresh}
							/>
						</Tooltip>
					</Space>
				</div>
			</div>

			{/* Table */}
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
						style: {
							cursor:
								record.type === "F" ? "pointer" : "default",
						},
					})}
				/>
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
		</div>
	);
}

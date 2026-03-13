import { Badge, Button, Empty, Tabs, theme, Tooltip } from "antd";
import {
	UpOutlined,
	DownOutlined,
	CheckCircleOutlined,
	CloseCircleOutlined,
	LoadingOutlined,
	ClockCircleOutlined,
	DeleteOutlined,
	ClearOutlined,
	CloudUploadOutlined,
	CloudDownloadOutlined,
} from "@ant-design/icons";
import { useTransferStore, type TaskType, type TransferTask } from "../stores/useTransferStore";

const STATUS_ICON: Record<string, React.ReactNode> = {
	waiting: <ClockCircleOutlined style={{ color: "var(--ant-color-text-tertiary)" }} />,
	active: <LoadingOutlined style={{ color: "var(--ant-color-primary)" }} />,
	done: <CheckCircleOutlined style={{ color: "var(--ant-color-success)" }} />,
	error: <CloseCircleOutlined style={{ color: "var(--ant-color-error)" }} />,
};

const STATUS_LABEL: Record<string, string> = {
	waiting: "等待中",
	active: "进行中",
	done: "已完成",
	error: "失败",
};

const TAB_ICON: Record<TaskType, React.ReactNode> = {
	upload: <CloudUploadOutlined />,
	download: <CloudDownloadOutlined />,
	delete: <DeleteOutlined />,
};

const TAB_LABEL: Record<TaskType, string> = {
	upload: "上传",
	download: "下载",
	delete: "删除",
};

function TaskList({ tasks, onRemove }: { tasks: TransferTask[]; onRemove: (id: string) => void }) {
	if (tasks.length === 0) {
		return <Empty description="暂无任务" image={Empty.PRESENTED_IMAGE_SIMPLE} style={{ padding: 24 }} />;
	}
	return (
		<div style={{ maxHeight: 240, overflowY: "auto" }}>
			{tasks.map((task) => (
				<div
					key={task.id}
					style={{
						display: "flex",
						alignItems: "center",
						gap: 8,
						padding: "6px 16px",
						fontSize: 13,
						borderBottom: "1px solid var(--ant-color-border-secondary)",
					}}
				>
					<span style={{ flexShrink: 0 }}>{STATUS_ICON[task.status]}</span>
					<span
						style={{
							flex: 1,
							overflow: "hidden",
							textOverflow: "ellipsis",
							whiteSpace: "nowrap",
						}}
						title={task.filename}
					>
						{task.filename}
					</span>
					<span
						style={{
							flexShrink: 0,
							fontSize: 12,
							color: task.status === "error" ? "var(--ant-color-error)" : "var(--ant-color-text-tertiary)",
						}}
						title={task.error}
					>
						{task.error ? task.error.slice(0, 30) : STATUS_LABEL[task.status]}
					</span>
					{(task.status === "done" || task.status === "error") && (
						<Tooltip title="移除">
							<Button
								type="text"
								size="small"
								icon={<DeleteOutlined />}
								style={{ flexShrink: 0 }}
								onClick={() => onRemove(task.id)}
							/>
						</Tooltip>
					)}
				</div>
			))}
		</div>
	);
}

export default function TransferManager() {
	const { tasks, visible, activeTab, setVisible, setActiveTab, removeTask, clearByType } =
		useTransferStore();
	const { token } = theme.useToken();

	const countByType = (type: TaskType) => {
		const active = tasks.filter((t) => t.type === type && (t.status === "active" || t.status === "waiting")).length;
		return active;
	};

	const totalActive = tasks.filter((t) => t.status === "active" || t.status === "waiting").length;

	const tabItems = (["upload", "download", "delete"] as TaskType[]).map((type) => {
		const typeTasks = tasks.filter((t) => t.type === type);
		const active = countByType(type);
		return {
			key: type,
			label: (
				<span>
					{TAB_ICON[type]} {TAB_LABEL[type]}
					{active > 0 && <Badge count={active} size="small" style={{ marginLeft: 6 }} />}
				</span>
			),
			children: (
				<>
					{typeTasks.length > 0 && (
						<div style={{ display: "flex", justifyContent: "flex-end", padding: "4px 16px 0" }}>
							<Button
								type="link"
								size="small"
								icon={<ClearOutlined />}
								onClick={() => clearByType(type, "done")}
							>
								清除已完成
							</Button>
						</div>
					)}
					<TaskList tasks={typeTasks} onRemove={removeTask} />
				</>
			),
		};
	});

	return (
		<div
			style={{
				position: "absolute",
				bottom: 0,
				left: 0,
				right: 0,
				zIndex: 50,
				background: token.colorBgContainer,
				borderTop: `1px solid ${token.colorBorderSecondary}`,
				transition: "height 0.25s ease",
				overflow: "hidden",
			}}
		>
			{/* Header bar - always visible */}
			<div
				style={{
					display: "flex",
					alignItems: "center",
					justifyContent: "space-between",
					padding: "0 16px",
					height: 36,
					cursor: "pointer",
					borderBottom: visible ? `1px solid ${token.colorBorderSecondary}` : undefined,
				}}
				onClick={() => setVisible(!visible)}
			>
				<span style={{ fontSize: 13, fontWeight: 500, display: "flex", alignItems: "center", gap: 6 }}>
					传输管理
					{totalActive > 0 && (
						<Badge count={totalActive} size="small" />
					)}
				</span>
				{visible ? <DownOutlined style={{ fontSize: 12 }} /> : <UpOutlined style={{ fontSize: 12 }} />}
			</div>

			{/* Panel content */}
			{visible && (
				<Tabs
					activeKey={activeTab}
					onChange={(k) => setActiveTab(k as TaskType)}
					items={tabItems}
					size="small"
					style={{ padding: "0 8px" }}
					tabBarStyle={{ marginBottom: 0 }}
				/>
			)}
		</div>
	);
}

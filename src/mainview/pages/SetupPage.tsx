import { Card, Form, Switch, Select, Button, Typography, Space } from "antd";
import { FolderOpenOutlined } from "@ant-design/icons";
import { useSetupStore } from "../stores/useSetupStore";
import { rpcRequest } from "../services/rpc-client";

export default function SetupPage() {
	const setup = useSetupStore();

	const handleChooseDownloadDir = async () => {
		const paths = await rpcRequest.chooseFolder({});
		if (paths && paths.length > 0) {
			setup.update("downloaddir", paths[0]);
		}
	};

	return (
		<div style={{ padding: 24, overflow: "auto", height: "100%" }}>
			<Typography.Title level={4} style={{ marginBottom: 24 }}>
				设置
			</Typography.Title>

			<Card style={{ maxWidth: 600 }}>
				<Form layout="horizontal" labelCol={{ span: 8 }} wrapperCol={{ span: 16 }}>
					<Form.Item label="分页加载">
						<Switch
							checked={setup.paging}
							onChange={(v) => setup.update("paging", v)}
						/>
					</Form.Item>

					<Form.Item label="删除不提示">
						<Switch
							checked={setup.deleteNoAsk}
							onChange={(v) => setup.update("deleteNoAsk", v)}
						/>
					</Form.Item>

					<Form.Item label="显示模式">
						<Select
							value={setup.showType}
							onChange={(v) => setup.update("showType", v)}
							options={[
								{ label: "列表", value: "list" },
								{ label: "网格", value: "grid" },
							]}
						/>
					</Form.Item>

					<Form.Item label="复制格式">
						<Select
							value={setup.copyType}
							onChange={(v) => setup.update("copyType", v)}
							options={[
								{ label: "URL", value: "url" },
								{ label: "Markdown", value: "markdown" },
							]}
						/>
					</Form.Item>

					<Form.Item label="下载目录">
						<Space>
							<Typography.Text type="secondary" style={{ maxWidth: 200 }} ellipsis>
								{setup.downloaddir || "默认"}
							</Typography.Text>
							<Button
								size="small"
								icon={<FolderOpenOutlined />}
								onClick={handleChooseDownloadDir}
							>
								选择
							</Button>
						</Space>
					</Form.Item>

					<Form.Item label="主题">
						<Select
							value={setup.theme}
							onChange={(v) => setup.update("theme", v)}
							options={[
								{ label: "浅色", value: "light" },
								{ label: "深色", value: "dark" },
								{ label: "跟随系统", value: "auto" },
							]}
						/>
					</Form.Item>
				</Form>
			</Card>
		</div>
	);
}

import { Typography, Button, Space, theme } from "antd";
import { GithubOutlined, CloudOutlined } from "@ant-design/icons";
import { rpcRequest } from "../services/rpc-client";

export default function AboutPage() {
	const { token } = theme.useToken();

	return (
		<div
			style={{
				height: "100vh",
				display: "flex",
				flexDirection: "column",
				alignItems: "center",
				justifyContent: "center",
			}}
		>
			<div className="electrobun-webkit-app-region-drag" style={{ position: "absolute", top: 0, left: 0, right: 0, height: 32 }} />

			<Space direction="vertical" align="center" size="large">
				<CloudOutlined style={{ fontSize: 64, color: token.colorPrimary }} />
				<Typography.Title level={3} style={{ margin: 0 }}>
					云存储管理客户端
				</Typography.Title>
				<Typography.Text type="secondary">v0.1.0</Typography.Text>
				<Typography.Paragraph type="secondary" style={{ textAlign: "center" }}>
					仿文件夹式管理、图片预览、拖拽上传
					<br />
					文件夹上传、同步、批量导出URL
				</Typography.Paragraph>
				<Button
					type="link"
					icon={<GithubOutlined />}
					onClick={() =>
						rpcRequest.openExternal({
							url: "https://github.com/willnewii/qiniuClient",
						})
					}
				>
					GitHub
				</Button>
			</Space>
		</div>
	);
}

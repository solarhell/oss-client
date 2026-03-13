import { useEffect } from "react";
import { Outlet, useNavigate, useLocation } from "react-router-dom";
import { Layout, Menu, Typography, Button, theme } from "antd";
import {
	SettingOutlined,
	SwapOutlined,
	LockOutlined,
} from "@ant-design/icons";
import { useAppStore } from "../stores/useAppStore";
import BucketIcon from "../components/BucketIcon";
import TransferManager from "../components/TransferManager";

const { Sider, Content } = Layout;
const { useToken } = theme;

export default function MainLayout() {
	const navigate = useNavigate();
	const location = useLocation();
	const { token } = useToken();
	const { bucketsInfo, currentBrand, setSelectedBucket, selectedBucket } =
		useAppStore();

	// Redirect to login if no data
	useEffect(() => {
		if (bucketsInfo.length === 0 && !currentBrand) {
			navigate("/login", { replace: true });
		}
	}, [bucketsInfo, currentBrand, navigate]);

	const isSetupPage = location.pathname.includes("setup");

	const bucketMenuItems = bucketsInfo.map((bucket) => ({
		key: bucket.name,
		icon: <BucketIcon />,
		title: bucket.name,
		label: (
			<span
				style={{
					display: "inline-flex",
					alignItems: "center",
					whiteSpace: "nowrap",
				}}
			>
				{bucket.name}
				{bucket.permission === 1 && (
					<LockOutlined
						style={{
							marginLeft: 4,
							fontSize: 10,
							color: "#faad14",
						}}
					/>
				)}
			</span>
		),
	}));

	return (
		<Layout style={{ height: "100vh" }}>
			{/* Draggable titlebar */}
			<div
				className="electrobun-webkit-app-region-drag"
				style={{
					height: 32,
					background: token.colorBgLayout,
					borderBottom: `1px solid ${token.colorBorderSecondary}`,
					display: "flex",
					alignItems: "center",
					justifyContent: "center",
					flexShrink: 0,
				}}
			>
				<Typography.Text
					style={{ color: token.colorTextSecondary, fontSize: 12 }}
				>
					云存储管理客户端
				</Typography.Text>
			</div>

			<Layout style={{ flex: 1, minHeight: 0 }}>
				<Sider
					width="auto"
					className="sidebar-flex"
					style={{ background: token.colorBgContainer }}
				>
					{/* Switch account */}
					<div style={{ padding: "12px 16px 8px", flexShrink: 0 }}>
						<Button
							size="small"
							block
							icon={<SwapOutlined />}
							onClick={() => navigate("/login")}
						>
							切换账号
						</Button>
					</div>

					{/* Bucket list - scrollable */}
					<div
						style={{
							flex: 1,
							minHeight: 0,
							overflowY: "auto",
							overflowX: "hidden",
						}}
					>
						<Menu
							mode="inline"
							selectedKeys={
								isSetupPage ? [] : [selectedBucket || ""]
							}
							onClick={({ key }) => {
								setSelectedBucket(key);
								if (location.pathname !== "/main") {
									navigate("/main");
								}
							}}
							items={[
								{
									key: "buckets-group",
									label: "存储桶",
									type: "group",
									children: bucketMenuItems,
								},
							]}
						/>
					</div>

					{/* Settings at bottom */}
					<div
						style={{
							flexShrink: 0,
							borderTop: `1px solid ${token.colorBorderSecondary}`,
							paddingBottom: 8,
						}}
					>
						<Menu
							mode="inline"
							selectedKeys={isSetupPage ? ["setup"] : []}
							onClick={() => navigate("/main/setup")}
							items={[
								{
									key: "setup",
									icon: <SettingOutlined />,
									label: "设置",
								},
							]}
						/>
					</div>
				</Sider>

				<Content
					style={{
						background: token.colorBgLayout,
						overflow: "hidden",
						display: "flex",
						flexDirection: "column",
						position: "relative",
					}}
				>
					<div style={{ flex: 1, minHeight: 0, overflow: "hidden", display: "flex", flexDirection: "column" }}>
						<Outlet />
					</div>
					<TransferManager />
				</Content>
			</Layout>
		</Layout>
	);
}

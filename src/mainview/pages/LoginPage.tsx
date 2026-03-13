import { useState, useEffect } from "react";
import { useNavigate } from "react-router-dom";
import {
	Card,
	Button,
	Input,
	Alert,
	Typography,
	Space,
	Spin,
	Divider,
	Modal,
	Tooltip,
	Empty,
	theme,
} from "antd";
import {
	CloudOutlined,
	LockOutlined,
	KeyOutlined,
	DeleteOutlined,
	LoginOutlined,
	EditOutlined,
	PlusOutlined,
	UserOutlined,
} from "@ant-design/icons";
import { rpcRequest } from "../services/rpc-client";
import { useAppStore } from "../stores/useAppStore";
import brand from "../provider/brand";

interface SavedAccount {
	uuid: string;
	key: string; // provider brand key
	name: string; // provider display name
	access_key: string;
	secret_key: string;
	remark?: string;
}

export default function LoginPage() {
	const navigate = useNavigate();
	const { setBucketsInfo, setCurrentBrand } = useAppStore();
	const { token } = theme.useToken();

	const [accessKey, setAccessKey] = useState("");
	const [secretKey, setSecretKey] = useState("");
	const [remark, setRemark] = useState("");
	const [loading, setLoading] = useState(false);
	const [error, setError] = useState("");
	const [savedAccounts, setSavedAccounts] = useState<SavedAccount[]>([]);
	const [showAddForm, setShowAddForm] = useState(false);
	const [loginningUuid, setLoginningUuid] = useState("");
	const [loadingAccounts, setLoadingAccounts] = useState(true);

	// Load saved accounts
	useEffect(() => {
		(async () => {
			try {
				const existing = ((await rpcRequest.storageGet({ key: "provider_keys" })) ||
					[]) as SavedAccount[];
				const accounts = Array.isArray(existing) ? existing : [];
				setSavedAccounts(accounts);
				if (accounts.length === 0) setShowAddForm(true);
			} catch (e) {
				console.error("Load accounts error:", e);
			} finally {
				setLoadingAccounts(false);
			}
		})();
	}, []);

	const loginWithAccount = async (account: SavedAccount) => {
		setLoginningUuid(account.uuid);
		setLoading(true);
		setError("");

		try {
			await rpcRequest.providerInit({
				brandKey: account.key,
				accessKey: account.access_key,
				secretKey: account.secret_key,
			});
			const buckets = await rpcRequest.providerGetBuckets({});

			setCurrentBrand(account.key);
			setBucketsInfo(buckets);
			navigate("/main", { replace: true });
		} catch (e) {
			console.error("Login error:", e);
			setError(`登录失败: ${e instanceof Error ? e.message : "请检查密钥"}`);
			setLoginningUuid("");
		} finally {
			setLoading(false);
		}
	};

	const handleAddAccount = async () => {
		if (!accessKey.trim() || !secretKey.trim()) {
			setError("请输入 AccessKey 和 SecretKey");
			return;
		}

		setLoading(true);
		setError("");

		try {
			// Verify credentials first
			await rpcRequest.providerInit({
				brandKey: "aliyun",
				accessKey: accessKey.trim(),
				secretKey: secretKey.trim(),
			});
			const buckets = await rpcRequest.providerGetBuckets({});

			// Save account
			const newAccount: SavedAccount = {
				uuid: crypto.randomUUID(),
				key: "aliyun",
				name: "阿里云",
				access_key: accessKey.trim(),
				secret_key: secretKey.trim(),
				remark: remark.trim() || undefined,
			};

			const updated = [...savedAccounts, newAccount];
			await rpcRequest.storageSet({ key: "provider_keys", value: updated });
			setSavedAccounts(updated);

			setCurrentBrand("aliyun");
			setBucketsInfo(buckets);
			navigate("/main", { replace: true });
		} catch (e) {
			console.error("Add account error:", e);
			setError(`验证失败: ${e instanceof Error ? e.message : "请检查密钥"}`);
		} finally {
			setLoading(false);
		}
	};

	const handleEditRemark = (account: SavedAccount) => {
		let newRemark = account.remark || "";
		Modal.confirm({
			title: "编辑备注",
			icon: <EditOutlined />,
			content: (
				<Input
					defaultValue={newRemark}
					placeholder="输入备注，如：生产环境"
					onChange={(e) => { newRemark = e.target.value; }}
					autoFocus
				/>
			),
			okText: "保存",
			cancelText: "取消",
			onOk: async () => {
				const updated = savedAccounts.map((a) =>
					a.uuid === account.uuid ? { ...a, remark: newRemark.trim() || undefined } : a,
				);
				await rpcRequest.storageSet({ key: "provider_keys", value: updated });
				setSavedAccounts(updated);
			},
		});
	};

	const handleDeleteAccount = (account: SavedAccount) => {
		Modal.confirm({
			title: "删除账号",
			content: `确定要删除「${account.remark || displayAK(account.access_key)}」吗？`,
			okText: "删除",
			okType: "danger",
			cancelText: "取消",
			onOk: async () => {
				const updated = savedAccounts.filter((a) => a.uuid !== account.uuid);
				await rpcRequest.storageSet({ key: "provider_keys", value: updated });
				setSavedAccounts(updated);
				if (updated.length === 0) setShowAddForm(true);
			},
		});
	};

	const displayAK = (key: string) => key;

	if (loadingAccounts) {
		return (
			<div style={{ height: "100vh", display: "flex", alignItems: "center", justifyContent: "center" }}>
				<Spin />
			</div>
		);
	}

	return (
		<div style={{ height: "100vh", display: "flex", flexDirection: "column", background: token.colorBgLayout }}>
			<div className="electrobun-webkit-app-region-drag" style={{ height: 32, flexShrink: 0 }} />

			<div style={{ flex: 1, display: "flex", alignItems: "center", justifyContent: "center", padding: 24 }}>
				<div style={{ width: "100%", maxWidth: 420 }}>
					<div style={{ textAlign: "center", marginBottom: 24 }}>
						<CloudOutlined style={{ fontSize: 40, color: token.colorPrimary }} />
						<Typography.Title level={4} style={{ marginTop: 8, marginBottom: 0 }}>
							云存储管理客户端
						</Typography.Title>
					</div>

					{/* Saved accounts */}
					{savedAccounts.length > 0 && (
						<Card
							size="small"
							title={<span style={{ fontSize: 13 }}>已保存的账号</span>}
							style={{ marginBottom: 16 }}
						>
							{savedAccounts.map((account) => (
								<div
									key={account.uuid}
									style={{
										display: "flex",
										alignItems: "center",
										padding: "8px 4px",
										borderRadius: 6,
										cursor: "pointer",
										transition: "background 0.15s",
									}}
									onMouseEnter={(e) => (e.currentTarget.style.background = token.colorFillTertiary)}
									onMouseLeave={(e) => (e.currentTarget.style.background = "transparent")}
								>
									<img
									src={brand[account.key]?.logo}
									alt={account.name}
									style={{ width: 20, height: 20, marginRight: 10, flexShrink: 0 }}
								/>
									<div style={{ flex: 1, minWidth: 0 }} onClick={() => loginWithAccount(account)}>
										<div style={{ fontSize: 13, fontWeight: 500, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
											{account.remark || displayAK(account.access_key)}
										</div>
										<div style={{ fontSize: 11, color: token.colorTextTertiary }}>
											{account.name} · {displayAK(account.access_key)}
										</div>
									</div>
									{loginningUuid === account.uuid && loading ? (
										<Spin size="small" style={{ marginLeft: 8 }} />
									) : (
										<div style={{ display: "flex", gap: 2, marginLeft: 8 }}>
											<Tooltip title="登录" mouseEnterDelay={0.5}>
												<Button
													type="text"
													size="small"
													icon={<LoginOutlined style={{ fontSize: 12 }} />}
													onClick={() => loginWithAccount(account)}
													style={{ width: 24, height: 24 }}
												/>
											</Tooltip>
											<Tooltip title="备注" mouseEnterDelay={0.5}>
												<Button
													type="text"
													size="small"
													icon={<EditOutlined style={{ fontSize: 12 }} />}
													onClick={() => handleEditRemark(account)}
													style={{ width: 24, height: 24 }}
												/>
											</Tooltip>
											<Tooltip title="删除" mouseEnterDelay={0.5}>
												<Button
													type="text"
													size="small"
													danger
													icon={<DeleteOutlined style={{ fontSize: 12 }} />}
													onClick={() => handleDeleteAccount(account)}
													style={{ width: 24, height: 24 }}
												/>
											</Tooltip>
										</div>
									)}
								</div>
							))}
						</Card>
					)}

					{/* Add new account */}
					{showAddForm ? (
						<Card
							size="small"
							title={<span style={{ fontSize: 13 }}>添加新账号</span>}
						>
							<Space direction="vertical" size="small" style={{ width: "100%" }}>
								<Input
									prefix={<EditOutlined />}
									placeholder="备注（可选，如：生产环境）"
									value={remark}
									onChange={(e) => setRemark(e.target.value)}
								/>
								<Input
									prefix={<KeyOutlined />}
									placeholder="阿里云 AccessKey ID"
									value={accessKey}
									onChange={(e) => setAccessKey(e.target.value)}
								/>
								<Input.Password
									prefix={<LockOutlined />}
									placeholder="阿里云 AccessKey Secret"
									value={secretKey}
									onChange={(e) => setSecretKey(e.target.value)}
									onPressEnter={handleAddAccount}
								/>

								{error && <Alert message={error} type="error" showIcon closable onClose={() => setError("")} />}

								<div style={{ display: "flex", gap: 8 }}>
									<Button
										type="primary"
										block
										loading={loading}
										onClick={handleAddAccount}
									>
										验证并保存
									</Button>
									{savedAccounts.length > 0 && (
										<Button onClick={() => { setShowAddForm(false); setError(""); }}>
											取消
										</Button>
									)}
								</div>
							</Space>
						</Card>
					) : (
						<Button
							type="dashed"
							block
							icon={<PlusOutlined />}
							onClick={() => { setShowAddForm(true); setError(""); }}
						>
							添加新账号
						</Button>
					)}
				</div>
			</div>
		</div>
	);
}

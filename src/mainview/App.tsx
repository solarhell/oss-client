import { RouterProvider } from "react-router-dom";
import { ConfigProvider, App as AntApp, theme } from "antd";
import zhCN from "antd/locale/zh_CN";
import router from "./router";
import { useEffect, useMemo, useSyncExternalStore } from "react";
import { useSetupStore } from "./stores/useSetupStore";

function useSystemDark() {
	const mql = typeof window !== "undefined"
		? window.matchMedia("(prefers-color-scheme: dark)")
		: null;
	return useSyncExternalStore(
		(cb) => {
			mql?.addEventListener("change", cb);
			return () => mql?.removeEventListener("change", cb);
		},
		() => mql?.matches ?? false,
	);
}

function App() {
	const loadSetup = useSetupStore((s) => s.load);
	const themeSetting = useSetupStore((s) => s.theme);
	const systemDark = useSystemDark();

	useEffect(() => {
		loadSetup();
	}, [loadSetup]);

	const isDark = useMemo(() => {
		if (themeSetting === "auto") return systemDark;
		return themeSetting === "dark";
	}, [themeSetting, systemDark]);

	useEffect(() => {
		console.log("[Theme Debug] themeSetting:", themeSetting, "isDark:", isDark);
		document.documentElement.style.colorScheme = isDark ? "dark" : "light";
	}, [isDark, themeSetting]);

	return (
		<ConfigProvider
			locale={zhCN}
			theme={{
				algorithm: isDark ? theme.darkAlgorithm : theme.defaultAlgorithm,
				cssVar: { key: isDark ? "dark" : "light" },
				token: {
					borderRadius: 6,
				},
			}}
		>
			<AntApp>
				<RouterProvider router={router} />
			</AntApp>
		</ConfigProvider>
	);
}

export default App;

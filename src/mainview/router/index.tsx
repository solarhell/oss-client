import { createHashRouter, Navigate } from "react-router-dom";
import MainLayout from "../pages/MainLayout";
import LoginPage from "../pages/LoginPage";
import BucketPage from "../pages/BucketPage";
import SetupPage from "../pages/SetupPage";
import AboutPage from "../pages/AboutPage";

const router = createHashRouter([
	{
		path: "/",
		element: <Navigate to="/login" replace />,
	},
	{
		path: "/login",
		element: <LoginPage />,
	},
	{
		path: "/main",
		element: <MainLayout />,
		children: [
			{
				index: true,
				element: <BucketPage />,
			},
			{
				path: "setup",
				element: <SetupPage />,
			},
		],
	},
	{
		path: "/about",
		element: <AboutPage />,
	},
]);

export default router;

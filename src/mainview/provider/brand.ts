import aliyunLogo from "../assets/providers/aliyun.svg";

export interface BrandInfo {
	key: string;
	name: string;
	logo: string;
	features: string[];
}

const brand: Record<string, BrandInfo> = {
	aliyun: {
		key: "aliyun",
		name: "阿里云",
		logo: aliyunLogo,
		features: ["paging"],
	},
	// 新增 provider 示例:
	// aws: {
	// 	key: "aws",
	// 	name: "AWS S3",
	// 	logo: awsLogo,
	// 	features: ["paging"],
	// },
};

export default brand;

export function hasFeature(brandKey: string, feature: string): boolean {
	return brand[brandKey]?.features.includes(feature) ?? false;
}

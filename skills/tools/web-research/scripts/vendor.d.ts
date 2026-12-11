declare module "*/url-validation.mjs" {
  export function validateUrlWithDns(
    url: string,
  ): Promise<{ valid: boolean; reason?: string }>;
}

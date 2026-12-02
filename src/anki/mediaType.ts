export function mediaType(name: string): string {
  return (
    (
      {
        png: "image/png",
        jpg: "image/jpeg",
        jpeg: "image/jpeg",
        gif: "image/gif",
        webp: "image/webp",
        svg: "image/svg+xml",
        avif: "image/avif",
      } as Record<string, string>
    )[name.split(".").pop()?.toLowerCase() ?? ""] ?? "application/octet-stream"
  );
}

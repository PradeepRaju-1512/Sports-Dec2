import type { AppTheme } from "../context/AppContext.tsx";

export function normalizeClubImageSlug(slug: string): string {
  return slug.trim().toLowerCase().replace(/-/g, "_");
}

export function getHeroImagePaths(theme: AppTheme): {
  primary: string;
  fallback: string | null;
} {
  if (theme === "dark") {
    return { primary: "/images/college.webp", fallback: "/images/college.webp" };
  }
  return {
    primary: "/images/college-l.jpeg",
    fallback: "/images/college-l.jpeg",
  };
}

export function getClubImagePaths(
  slug: string,
  bannerUrl: string | null | undefined,
  theme: AppTheme
): { primary: string; fallback: string } {
  const normalized = normalizeClubImageSlug(slug);
  const darkSrc = bannerUrl && bannerUrl.trim() ? bannerUrl : `/images/clubs/${normalized}.webp`;
  if (theme === "dark") {
    return { primary: darkSrc, fallback: `/images/clubs/${normalized}.webp` };
  }
  return {
    primary: `/images/clubs/${normalized}-l.webp`,
    fallback: darkSrc,
  };
}

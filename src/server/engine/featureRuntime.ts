import type { PrismaClient } from "../../../generated/prisma";
import { FEATURES } from "./features";

export async function getProjectFeatureMap(
  db: PrismaClient,
  projectId: string,
) {
  const overrides = await db.projectFeature.findMany({
    where: { projectId },
  });

  const overrideMap = new Map(overrides.map((feature) => [feature.featureId, feature.enabled]));

  return Object.fromEntries(
    FEATURES.map((feature) => [
      feature.id,
      overrideMap.has(feature.id)
        ? overrideMap.get(feature.id)
        : feature.defaultEnabled,
    ]),
  ) as Record<string, boolean | undefined>;
}

export async function assertProjectFeaturesEnabled(
  db: PrismaClient,
  projectId: string,
  requirements: Array<{ id: string; message: string }>,
) {
  const featureMap = await getProjectFeatureMap(db, projectId);

  for (const requirement of requirements) {
    if (!featureMap[requirement.id]) {
      throw new Error(requirement.message);
    }
  }

  return featureMap;
}

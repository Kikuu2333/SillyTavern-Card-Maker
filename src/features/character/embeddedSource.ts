interface EmbeddedResource {
  id: string;
  embeddedFromCardId?: string;
}

export function isEmbeddedResourceOf(resource: EmbeddedResource, cardId: string, resourceId: string | null | undefined) {
  return resource.id === resourceId && resource.embeddedFromCardId === cardId;
}

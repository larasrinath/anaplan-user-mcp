import type { AnaplanClient } from "./client.js";

const MAX_RESPONSE_CHARS = 50000; // truncation threshold

export class TransactionalApi {
  constructor(private client: AnaplanClient) {}

  async readCells(
    workspaceId: string,
    modelId: string,
    moduleId: string,
    viewId: string,
  ) {
    const res = await this.client.get<any>(
      `/models/${modelId}/views/${viewId}/data?format=v1`
    );
    return this.truncateResponse(res);
  }

  async getAllLineItems(modelId: string, includeAll = false) {
    const suffix = includeAll ? "?includeAll=true" : "";
    const res = await this.client.get<any>(`/models/${modelId}/lineItems${suffix}`);
    return res.items ?? [];
  }

  async getLineItemDimensions(modelId: string, lineItemId: string) {
    const res = await this.client.get<any>(
      `/models/${modelId}/lineItems/${lineItemId}/dimensions`
    );
    return res.dimensions ?? [];
  }

  async getAllViews(modelId: string) {
    const res = await this.client.get<any>(`/models/${modelId}/views`);
    return res.views ?? [];
  }

  async getAllModules(modelId: string) {
    const res = await this.client.get<any>(`/models/${modelId}/modules`);
    return res.modules ?? [];
  }

  async getModuleViews(modelId: string, moduleId: string) {
    const res = await this.client.get<any>(`/models/${modelId}/modules/${moduleId}/views`);
    return res.views ?? [];
  }

  async getModuleLineItems(modelId: string, moduleId: string, includeAll = false) {
    const suffix = includeAll ? "?includeAll=true" : "";
    const res = await this.client.get<any>(`/models/${modelId}/modules/${moduleId}/lineItems${suffix}`);
    return res.items ?? [];
  }

  async getViewMetadata(modelId: string, viewId: string) {
    return this.client.get<any>(`/models/${modelId}/views/${viewId}`);
  }

  async readCellsWithPages(modelId: string, viewId: string, pages?: Record<string, string>) {
    // Anaplan pages format: ?format=v1&pages=dimId:itemId,dimId2:itemId2
    let query = "?format=v1";
    if (pages && Object.keys(pages).length > 0) {
      const pairs = Object.entries(pages)
        .map(([dimId, itemId]) => `${dimId}:${itemId}`)
        .join(",");
      query += `&pages=${encodeURIComponent(pairs)}`;
    }
    const res = await this.client.get<any>(
      `/models/${modelId}/views/${viewId}/data${query}`
    );
    return this.truncateResponse(res);
  }

  private truncateResponse(data: any): any {
    const json = JSON.stringify(data);
    if (json.length <= MAX_RESPONSE_CHARS) return data;
    return {
      _truncated: true,
      _message: `Response too large (${json.length} characters). Use a more specific view or add filters to narrow results.`,
    };
  }
}

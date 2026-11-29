// Helper to synchronize company_media Vault state when scheduled posts are
// approved (scheduled) or published (posted + incremented counters).

function extractVaultIdsFromPosts(rows: Array<{ metadata?: unknown }>): string[] {
  const ids = new Set<string>();
  for (const r of rows || []) {
    const meta = r?.metadata && typeof r.metadata === 'object' ? (r.metadata as Record<string, unknown>) : null;
    const vid = meta && typeof meta.vault_asset_id === 'string' ? meta.vault_asset_id.trim() : '';
    if (vid) ids.add(vid);
  }
  return [...ids];
}

function extractCompanyMediaPath(url: string | null | undefined): string | null {
  if (!url || typeof url !== 'string') return null;
  const marker = '/storage/v1/object/public/company-media/';
  const idx = url.indexOf(marker);
  if (idx === -1) return null;
  const rawPath = url.slice(idx + marker.length).split('?')[0];
  try {
    return decodeURIComponent(rawPath);
  } catch {
    return rawPath;
  }
}

export async function markVaultAssetsScheduled(
  supabase: any,
  companyId: string,
  rows: Array<{ metadata?: unknown }>,
): Promise<void> {
  try {
    const ids = extractVaultIdsFromPosts(rows);
    if (ids.length === 0) return;

    await supabase
      .from('company_media')
      .update({ vault_status: 'scheduled' })
      .eq('company_id', companyId)
      .in('id', ids)
      .eq('vault_status', 'ready');

    await supabase
      .from('company_media')
      .update({ asset_validation_status: 'approved' })
      .eq('company_id', companyId)
      .in('id', ids)
      .eq('asset_validation_status', 'pending');
  } catch (err) {
    console.warn('[vault-sync] markVaultAssetsScheduled error:', err);
  }
}

export async function markVaultAssetPublished(supabase: any, post: any): Promise<void> {
  try {
    if (!post?.company_id) return;
    const meta = post.metadata && typeof post.metadata === 'object' ? (post.metadata as Record<string, unknown>) : null;
    const vaultId = meta && typeof meta.vault_asset_id === 'string' ? meta.vault_asset_id.trim() : '';

    let asset: { id: string; vault_status: string | null; asset_validation_status: string | null; times_posted: number | null } | null = null;

    if (vaultId) {
      const { data } = await supabase
        .from('company_media')
        .select('id, vault_status, asset_validation_status, times_posted')
        .eq('id', vaultId)
        .eq('company_id', post.company_id)
        .maybeSingle();
      asset = data ?? null;
    }

    if (!asset) {
      const candidates = [
        post.video_url,
        post.image_url,
        ...(Array.isArray(post.image_urls) ? post.image_urls : []),
      ];
      for (const url of candidates) {
        const filePath = extractCompanyMediaPath(url);
        if (!filePath) continue;
        const { data } = await supabase
          .from('company_media')
          .select('id, vault_status, asset_validation_status, times_posted')
          .eq('company_id', post.company_id)
          .eq('file_path', filePath)
          .limit(1)
          .maybeSingle();
        if (data) {
          asset = data;
          break;
        }
      }
    }

    if (!asset) return;

    const patch: Record<string, unknown> = {
      times_posted: Number(asset.times_posted || 0) + 1,
      last_posted_at: new Date().toISOString(),
    };
    if (asset.vault_status !== 'evergreen') {
      patch.vault_status = 'posted';
    }
    if (asset.asset_validation_status === 'pending') {
      patch.asset_validation_status = 'approved';
    }

    await supabase
      .from('company_media')
      .update(patch)
      .eq('id', asset.id)
      .eq('company_id', post.company_id);
  } catch (err) {
    console.warn('[vault-sync] markVaultAssetPublished error:', err);
  }
}

import { NextRequest, NextResponse } from 'next/server';
import { blogUtils } from '@/lib/blog';
import { BlogAPIResponse, BlogStats } from '@/types/blog';
import { getSessionFromRequest } from '@/lib/auth/session';

// GET /api/blog/stats - Get blog statistics
export async function GET(request: NextRequest) {
  try {
    // The editor's own data, drafts included, so only ever the session's store.
    const storeId = (await getSessionFromRequest(request))?.storeId;
    if (!storeId) {
      return NextResponse.json({ success: false, error: 'Authentication required' }, { status: 401 });
    }

    const stats = await blogUtils.getBlogStats(storeId);
    
    const response: BlogAPIResponse<BlogStats> = {
      success: true,
      data: stats
    };
    
    return NextResponse.json(response);
  } catch (error) {
    console.error('Error fetching blog statistics:', error);
    
    const response: BlogAPIResponse<null> = {
      success: false,
      error: 'Failed to fetch blog statistics'
    };
    
    return NextResponse.json(response, { status: 500 });
  }
}
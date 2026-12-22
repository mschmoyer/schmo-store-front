import { NextRequest, NextResponse } from 'next/server';
import { blogUtils } from '@/lib/blog';
import { BlogAPIResponse } from '@/types/blog';
import { getSessionFromRequest } from '@/lib/auth/session';

// GET /api/blog/categories - Get all blog categories
export async function GET(request: NextRequest) {
  try {
    // The editor's own data, drafts included, so only ever the session's store.
    const storeId = (await getSessionFromRequest(request))?.storeId;
    if (!storeId) {
      return NextResponse.json({ success: false, error: 'Authentication required' }, { status: 401 });
    }

    const categories = await blogUtils.getBlogCategories(storeId);
    
    const response: BlogAPIResponse<string[]> = {
      success: true,
      data: categories
    };
    
    return NextResponse.json(response);
  } catch (error) {
    console.error('Error fetching blog categories:', error);
    
    const response: BlogAPIResponse<null> = {
      success: false,
      error: 'Failed to fetch blog categories'
    };
    
    return NextResponse.json(response, { status: 500 });
  }
}
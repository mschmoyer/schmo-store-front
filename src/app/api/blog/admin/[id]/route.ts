import { NextRequest, NextResponse } from 'next/server';
import { db } from '@/lib/database/connection';
import { AdminApiError } from '@/lib/api/AdminApiError';
import { saveWithMedia } from '@/lib/media/references';
import { requireAuth } from '@/lib/auth/session';
import { BlogPost, BlogAPIResponse } from '@/types/blog';

// GET /api/blog/admin/[id] - Get a single blog post for admin editing
export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    // Require authentication for admin access
    const user = await requireAuth(request);
    const storeId = user.storeId;
    const { id: blogId } = await params;
    
    console.log('Admin blog fetch - Store ID:', storeId);
    console.log('Admin blog fetch - Blog ID:', blogId);
    
    if (!storeId) {
      return NextResponse.json(
        { success: false, error: 'No store associated with user account' },
        { status: 400 }
      );
    }
    
    if (!blogId) {
      return NextResponse.json(
        { success: false, error: 'Blog post ID is required' },
        { status: 400 }
      );
    }
    
    // Get the blog post (admin can see all statuses)
    const result = await db.query(`
      SELECT 
        id,
        store_id,
        title,
        slug,
        content,
        excerpt,
        meta_title,
        meta_description,
        featured_image_url,
        status,
        published_at,
        scheduled_for,
        tags,
        category,
        view_count,
        created_at,
        updated_at
      FROM blog_posts 
      WHERE id = $1 AND store_id = $2
    `, [blogId, storeId]);
    
    if (result.rows.length === 0) {
      console.log('Blog post not found for Store ID:', storeId, 'Blog ID:', blogId);
      return NextResponse.json(
        { success: false, error: 'Blog post not found' },
        { status: 404 }
      );
    }
    
    const post = result.rows[0];
    console.log('Blog post found:', post.title, '(ID:', post.id, ')');
    
    // Transform the data to match BlogPost interface
    const blogPost: BlogPost = {
      id: String(post.id),
      title: String(post.title),
      slug: String(post.slug),
      content: String(post.content),
      excerpt: post.excerpt ? String(post.excerpt) : undefined,
      featured_image: post.featured_image_url ? String(post.featured_image_url) : undefined,
      meta_title: post.meta_title ? String(post.meta_title) : undefined,
      meta_description: post.meta_description ? String(post.meta_description) : undefined,
      status: String(post.status) as 'draft' | 'published' | 'scheduled',
      published_at: post.published_at ? String(post.published_at) : undefined,
      scheduled_for: post.scheduled_for ? String(post.scheduled_for) : undefined,
      tags: Array.isArray(post.tags) ? post.tags : [],
      view_count: Number(post.view_count) || 0,
      created_at: String(post.created_at),
      updated_at: String(post.updated_at)
    };
    
    const response: BlogAPIResponse<BlogPost> = {
      success: true,
      data: blogPost
    };
    
    return NextResponse.json(response);
  } catch (error) {
    console.error('Error fetching admin blog post:', error);
    
    const response: BlogAPIResponse<null> = {
      success: false,
      error: 'Failed to fetch blog post'
    };
    
    return NextResponse.json(response, { status: 500 });
  }
}

// PUT /api/blog/admin/[id] - Update a blog post (admin only)
export async function PUT(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    // Require authentication for admin access
    const user = await requireAuth(request);
    const storeId = user.storeId;
    const { id: blogId } = await params;
    
    console.log('Admin blog update - Store ID:', storeId);
    console.log('Admin blog update - Blog ID:', blogId);
    
    if (!storeId) {
      return NextResponse.json(
        { success: false, error: 'No store associated with user account' },
        { status: 400 }
      );
    }
    
    const body = await request.json();
    console.log('Admin blog update - Request body keys:', Object.keys(body));
    
    // Update the blog post
    // These are the names the editor sends. This read `featuredImageUrl`, `metaTitle` and so on, which
    // nothing sends, so every edit cleared the image, the search fields and the publish date.
    const result = await saveWithMedia(
      db,
      [body.content, body.featured_image],
      (q) =>
        q.query(
          'SELECT content, featured_image_url FROM blog_posts WHERE id = $1 AND store_id = $2 FOR UPDATE',
          [blogId, storeId]
        ),
      (q) => q.query(`
      UPDATE blog_posts 
      SET 
        title = $1,
        slug = $2,
        content = $3,
        excerpt = $4,
        meta_title = $5,
        meta_description = $6,
        featured_image_url = $7,
        status = $8,
        published_at = $9,
        scheduled_for = $10,
        tags = $11,
        category = $12,
        updated_at = NOW()
      WHERE id = $13 AND store_id = $14
      RETURNING id, title, slug, status
    `, [
      body.title,
      body.slug,
      body.content,
      body.excerpt,
      body.meta_title,
      body.meta_description,
      body.featured_image || null,
      body.status,
      body.published_at || null,
      body.scheduled_for || null,
      body.tags || [],
      body.categories?.[0] ?? null,
      blogId,
      storeId
    ])
    );

    if (result.rows.length === 0) {
      console.log('Blog post not found for update - Store ID:', storeId, 'Blog ID:', blogId);
      return NextResponse.json(
        { success: false, error: 'Blog post not found or unauthorized' },
        { status: 404 }
      );
    }
    
    const updatedPost = result.rows[0];
    console.log('Blog post updated successfully:', updatedPost.title, '(ID:', updatedPost.id, ')');
    
    const response: BlogAPIResponse<{ id: string; title: string; slug: string; status: string }> = {
      success: true,
      data: {
        id: String(updatedPost.id),
        title: String(updatedPost.title),
        slug: String(updatedPost.slug),
        status: String(updatedPost.status)
      }
    };
    
    return NextResponse.json(response);
  } catch (error) {
    if (error instanceof AdminApiError) {
      return NextResponse.json({ success: false, error: error.message }, { status: error.status });
    }
    console.error('Error updating admin blog post:', error);
    
    const response: BlogAPIResponse<null> = {
      success: false,
      error: 'Failed to update blog post'
    };
    
    return NextResponse.json(response, { status: 500 });
  }
}
/**
 * Delete a blog post.
 *
 * DELETE /api/blog/admin/[id] — session required.
 *
 * This handler exists because the one the admin UI used to call,
 * `DELETE /api/blog/[id]`, took its `store_id` from a **query parameter** and
 * only consulted the session when that parameter was absent. Supplying
 * `?storeId=<victim>` therefore skipped authentication entirely, and store ids
 * are publicly enumerable from `GET /api/stores/public`. Any unauthenticated
 * caller could delete or rewrite any tenant's posts. Both write handlers on
 * that route are gone; this is where the operation lives now.
 *
 * The store comes from the verified session and nowhere else, and it is in the
 * `WHERE` clause, so a post id belonging to another tenant deletes nothing
 * rather than being silently destroyed.
 *
 * @param request - Incoming request carrying the session
 * @param params - Route params holding the post id
 * @returns 200 on delete, 404 when the post is not this store's, 401 without a session
 */
export async function DELETE(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const user = await requireAuth(request);
    const storeId = user.storeId;
    const { id: blogId } = await params;

    if (!storeId) {
      return NextResponse.json(
        { success: false, error: 'No store associated with user account' },
        { status: 400 }
      );
    }

    const result = await db.query(
      'DELETE FROM blog_posts WHERE id = $1 AND store_id = $2 RETURNING id',
      [blogId, storeId]
    );

    if (result.rows.length === 0) {
      return NextResponse.json(
        { success: false, error: 'Blog post not found or unauthorized' },
        { status: 404 }
      );
    }

    const response: BlogAPIResponse<null> = {
      success: true,
      data: null,
      message: 'Blog post deleted'
    };

    return NextResponse.json(response);
  } catch (error) {
    console.error('Error deleting admin blog post:', error);

    const response: BlogAPIResponse<null> = {
      success: false,
      error: 'Failed to delete blog post'
    };

    return NextResponse.json(response, { status: 500 });
  }
}

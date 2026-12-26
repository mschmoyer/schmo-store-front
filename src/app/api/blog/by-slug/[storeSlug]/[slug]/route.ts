import { NextRequest, NextResponse } from 'next/server';
import { db } from '@/lib/database/connection';
import { publicStoreSql } from '@/lib/database/public-store';
import { BlogPost, BlogAPIResponse } from '@/types/blog';
import { sanitizeRichText } from '@/app/store/_lib/html';

// GET /api/blog/by-slug/[storeSlug]/[slug] - Get a single published blog post by slug
export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ storeSlug: string; slug: string }> }
) {
  try {
    const { storeSlug, slug } = await params;
    
    if (!storeSlug || !slug) {
      return NextResponse.json(
        { success: false, error: 'Store slug and blog slug are required' },
        { status: 400 }
      );
    }
    
    // Get the blog post by slug and store slug (public access - only published posts)
    const result = await db.query(`
      SELECT 
        bp.id,
        bp.store_id,
        bp.title,
        bp.slug,
        bp.content,
        bp.excerpt,
        bp.meta_title,
        bp.meta_description,
        bp.featured_image_url,
        bp.status,
        bp.published_at,
        bp.scheduled_for,
        bp.tags,
        bp.category,
        bp.view_count,
        bp.created_at,
        bp.updated_at,
        s.store_name,
        s.store_slug,
        s.theme_name
      FROM blog_posts bp
      JOIN stores s ON bp.store_id = s.id
      WHERE bp.slug = $1 
        AND s.store_slug = $2 
        AND bp.status = 'published'
        AND (bp.published_at IS NULL OR bp.published_at <= NOW())
        AND ${publicStoreSql('s')}
    `, [slug, storeSlug]);
    
    if (result.rows.length === 0) {
      return NextResponse.json(
        { success: false, error: 'Blog post not found' },
        { status: 404 }
      );
    }
    
    const post = result.rows[0];
    
    // Increment view count
    await db.query(`
      UPDATE blog_posts 
      SET view_count = view_count + 1 
      WHERE id = $1
    `, [post.id]);
    
    // Transform the data to match BlogPost interface
    const blogPost: BlogPost = {
      id: String(post.id),
      title: String(post.title),
      slug: String(post.slug),
      // Sanitised here, at the boundary that serves it.
      //
      // The consumer, `src/app/blog/[storeSlug]/[slug]/page.tsx`, is a client
      // component that puts this string straight into
      // `dangerouslySetInnerHTML`. `innerHTML` does not run `<script>`, but it
      // very much runs `<img src=x onerror=...>` and `<svg onload=...>` — so
      // this was stored XSS on a merchant's storefront, on the same origin as
      // `/admin`.
      //
      // Sanitising on read rather than only on write is deliberate: rows
      // written before the write-side guard existed are already in the
      // database, and a render-time boundary is the only one that protects
      // them. Writes are sanitised too (`blogUtils.createBlogPost` /
      // `updateBlogPost`), so the two are belt and braces, which is the correct
      // posture for a raw-HTML sink.
      content: sanitizeRichText(String(post.content)),
      excerpt: post.excerpt ? String(post.excerpt) : undefined,
      featured_image: post.featured_image_url ? String(post.featured_image_url) : undefined,
      meta_title: post.meta_title ? String(post.meta_title) : undefined,
      meta_description: post.meta_description ? String(post.meta_description) : undefined,
      status: String(post.status) as 'draft' | 'published' | 'scheduled',
      published_at: post.published_at ? String(post.published_at) : undefined,
      scheduled_for: post.scheduled_for ? String(post.scheduled_for) : undefined,
      tags: Array.isArray(post.tags) ? post.tags : [],
      view_count: Number(post.view_count) + 1, // Include the incremented view count
      created_at: String(post.created_at),
      updated_at: String(post.updated_at)
    };
    
    const response: BlogAPIResponse<BlogPost> = {
      success: true,
      data: blogPost
    };
    
    return NextResponse.json(response);
  } catch (error) {
    console.error('Error fetching blog post by slug:', error);
    
    const response: BlogAPIResponse<null> = {
      success: false,
      error: 'Failed to fetch blog post'
    };
    
    return NextResponse.json(response, { status: 500 });
  }
}
import { NextRequest, NextResponse } from 'next/server';
import { sourceOf } from '@/lib/auth/events';
import { limitByIp } from '@/lib/auth/public-limit';
import { db } from '@/lib/database/connection';
import { isPublicStore } from '@/lib/database/public-store';

export async function POST(request: NextRequest) {
  try {
    const limited = await limitByIp(request, 'visitors', 300);
    if (limited) return limited;

    const { storeId, pagePath } = await request.json();
    if (!(await isPublicStore(storeId))) {
      return NextResponse.json({ success: false }, { status: 404 });
    }
    
    const { ip, userAgent } = sourceOf(request.headers);
    const page = typeof pagePath === 'string' ? pagePath.slice(0, 500) : null;

    // Insert visitor record (will be ignored if IP already visited today due to UNIQUE constraint)
    await db.query(`
      INSERT INTO visitors (store_id, ip_address, visited_date, user_agent, page_path)
      VALUES ($1, $2, CURRENT_DATE, $3, $4)
      ON CONFLICT (store_id, ip_address, visited_date) DO NOTHING
    `, [storeId, ip ?? '127.0.0.1', userAgent ?? '', page]);
    
    return NextResponse.json({ success: true });
  } catch (error) {
    console.error('Error tracking visitor:', error);
    return NextResponse.json({ success: false }, { status: 500 });
  }
}
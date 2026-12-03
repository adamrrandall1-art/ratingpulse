import { NextRequest, NextResponse } from 'next/server';

const buildOfficialWriteReviewUrl = (placeId: string) =>
  `https://search.google.com/local/writereview?placeid=${encodeURIComponent(placeId.trim())}`;

export async function GET(req: NextRequest) {
  try {
    const { searchParams } = new URL(req.url);
    const query = (searchParams.get('q') || searchParams.get('query') || '').trim();
    const placeId = (searchParams.get('placeId') || '').trim();

    const apiKey =
      process.env.GOOGLE_PLACES_API_KEY ||
      process.env.NEXT_PUBLIC_GOOGLE_PLACES_API_KEY ||
      '';

    if (!apiKey) {
      return NextResponse.json(
        { success: false, error: 'Google Places API key is not configured.' },
        { status: 500 }
      );
    }

    // 1. Fetch Place Details if placeId is provided
    if (placeId) {
      // Try Places API (New) first for displayName, formattedAddress, rating, userRatingCount
      try {
        const newApiRes = await fetch(
          `https://places.googleapis.com/v1/places/${encodeURIComponent(placeId)}`,
          {
            headers: {
              'X-Goog-Api-Key': apiKey,
              'X-Goog-FieldMask': 'id,displayName,formattedAddress,rating,userRatingCount,googleMapsUri',
            },
          }
        );
        if (newApiRes.ok) {
          const p = await newApiRes.json();
          const resolvedId = p.id || placeId;
          const resolvedName = p.displayName?.text || '';
          if (resolvedName) {
            return NextResponse.json({
              success: true,
              place: {
                placeId: resolvedId,
                name: resolvedName,
                displayName: resolvedName,
                businessName: resolvedName,
                formattedAddress: p.formattedAddress || '',
                rating: typeof p.rating === 'number' ? p.rating : null,
                userRatingCount: typeof p.userRatingCount === 'number' ? p.userRatingCount : 0,
                reviewCount: typeof p.userRatingCount === 'number' ? p.userRatingCount : 0,
                reviewUrl: buildOfficialWriteReviewUrl(resolvedId),
                googleMapsUrl: p.googleMapsUri || '',
              },
            });
          }
        }
      } catch (newErr) {
        console.warn('[Google Places Details New API fallback]:', newErr);
      }

      // Fallback to classic Google Places Details API
      const detailsUrl = `https://maps.googleapis.com/maps/api/place/details/json?place_id=${encodeURIComponent(
        placeId
      )}&fields=place_id,name,formatted_address,rating,user_ratings_total,url&key=${apiKey}`;

      const res = await fetch(detailsUrl);
      const data = await res.json();

      if (data.status === 'OK' && data.result) {
        const place = data.result;
        const resolvedId = place.place_id || placeId;
        return NextResponse.json({
          success: true,
          place: {
            placeId: resolvedId,
            name: place.name || '',
            displayName: place.name || '',
            businessName: place.name || '',
            formattedAddress: place.formatted_address || '',
            rating: typeof place.rating === 'number' ? place.rating : null,
            userRatingCount: typeof place.user_ratings_total === 'number' ? place.user_ratings_total : 0,
            reviewCount: typeof place.user_ratings_total === 'number' ? place.user_ratings_total : 0,
            reviewUrl: buildOfficialWriteReviewUrl(resolvedId),
            googleMapsUrl: place.url || '',
          },
        });
      }

      const status = data.status === 'OVER_QUERY_LIMIT' ? 429 : data.status === 'REQUEST_DENIED' ? 403 : 404;
      return NextResponse.json(
        { success: false, error: data.error_message || data.status || 'Place details not found' },
        { status }
      );
    }

    // 2. Search businesses by name/city if query is provided
    if (query) {
      // Try Places API (New) Text Search first — returns real displayName, formattedAddress, rating, userRatingCount
      try {
        const textNewRes = await fetch('https://places.googleapis.com/v1/places:searchText', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'X-Goog-Api-Key': apiKey,
            'X-Goog-FieldMask':
              'places.id,places.displayName,places.formattedAddress,places.rating,places.userRatingCount,places.googleMapsUri',
          },
          body: JSON.stringify({ textQuery: query, maxResultCount: 6 }),
        });

        if (textNewRes.ok) {
          const textNewData = await textNewRes.json();
          if (Array.isArray(textNewData.places) && textNewData.places.length > 0) {
            const predictions = textNewData.places.map((p: any) => ({
              placeId: p.id,
              name: p.displayName?.text || '',
              displayName: p.displayName?.text || '',
              businessName: p.displayName?.text || '',
              formattedAddress: p.formattedAddress || '',
              description: `${p.displayName?.text || ''}${p.formattedAddress ? ` — ${p.formattedAddress}` : ''}`,
              rating: typeof p.rating === 'number' ? p.rating : null,
              userRatingCount: typeof p.userRatingCount === 'number' ? p.userRatingCount : 0,
              reviewCount: typeof p.userRatingCount === 'number' ? p.userRatingCount : 0,
              reviewUrl: buildOfficialWriteReviewUrl(p.id),
            }));
            return NextResponse.json({ success: true, predictions });
          }
        }
      } catch (newSearchErr) {
        console.warn('[Google Places New TextSearch fallback]:', newSearchErr);
      }

      // Fallback to classic Google Places Autocomplete
      const autocompleteUrl = `https://maps.googleapis.com/maps/api/place/autocomplete/json?input=${encodeURIComponent(
        query
      )}&types=establishment&key=${apiKey}`;

      const res = await fetch(autocompleteUrl);
      const data = await res.json();

      if (data.status === 'OK' && data.predictions && data.predictions.length > 0) {
        const predictions = data.predictions.map((p: any) => ({
          placeId: p.place_id,
          name: p.structured_formatting?.main_text || p.description,
          displayName: p.structured_formatting?.main_text || p.description,
          businessName: p.structured_formatting?.main_text || p.description,
          formattedAddress: p.structured_formatting?.secondary_text || p.description,
          description: p.description,
        }));

        return NextResponse.json({ success: true, predictions });
      }

      // Fallback to classic Text Search
      try {
        const textSearchUrl = `https://maps.googleapis.com/maps/api/place/textsearch/json?query=${encodeURIComponent(
          query
        )}&key=${apiKey}`;

        const textRes = await fetch(textSearchUrl);
        const textData = await textRes.json();

        if (textData.status === 'OK' && Array.isArray(textData.results) && textData.results.length > 0) {
          const predictions = textData.results.slice(0, 6).map((r: any) => ({
            placeId: r.place_id,
            name: r.name || '',
            displayName: r.name || '',
            businessName: r.name || '',
            formattedAddress: r.formatted_address || '',
            description: `${r.name} — ${r.formatted_address || ''}`,
            rating: typeof r.rating === 'number' ? r.rating : null,
            userRatingCount: typeof r.user_ratings_total === 'number' ? r.user_ratings_total : 0,
            reviewCount: typeof r.user_ratings_total === 'number' ? r.user_ratings_total : 0,
            reviewUrl: buildOfficialWriteReviewUrl(r.place_id),
          }));

          return NextResponse.json({ success: true, predictions });
        }

        if (textData.status === 'OVER_QUERY_LIMIT' || textData.status === 'REQUEST_DENIED') {
          return NextResponse.json(
            { success: false, error: textData.error_message || textData.status },
            { status: textData.status === 'OVER_QUERY_LIMIT' ? 429 : 403 }
          );
        }
      } catch (textErr) {
        console.warn('[Places TextSearch fallback exception]:', textErr);
      }

      return NextResponse.json({
        success: true,
        predictions: [],
        status: data.status,
      });
    }

    return NextResponse.json(
      { success: false, error: 'Either query (q) or placeId is required' },
      { status: 400 }
    );
  } catch (error: any) {
    console.error('[Google Places API Error]:', error);
    return NextResponse.json(
      { success: false, error: error.message || 'Internal error' },
      { status: 500 }
    );
  }
}

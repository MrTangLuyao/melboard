import React, { useState } from 'react';

const EMBEDDED_MAP_URL = 'https://use.mazemap.com/#campuses=unimelb';
const OFFICIAL_MAP_URL = 'https://maps.unimelb.edu.au/parkville';
const QUICK_SEARCHES = [
  ['厕所', 'toilet'],
  ['图书馆', 'library'],
  ['教学楼', 'building'],
  ['咖啡', 'cafe'],
  ['自习', 'study space'],
  ['无障碍', 'accessible toilet'],
];

function mapSearchUrl(keyword) {
  return `${EMBEDDED_MAP_URL}&search=${encodeURIComponent(keyword)}`;
}

export function CampusMap({ searchInputRef }) {
  const [mapLoading, setMapLoading] = useState(true);
  const [mapUrl, setMapUrl] = useState(EMBEDDED_MAP_URL);

  const searchMap = (keyword) => {
    setMapLoading(true);
    setMapUrl(mapSearchUrl(keyword));
  };

  return (
    <section className="r-map-view r-map-view-plain" aria-label="墨大校园地图">
      <div className="r-map-quickbar" aria-label="地图快捷搜索">
        {QUICK_SEARCHES.map(([label, keyword]) => (
          <button
            key={keyword}
            type="button"
            onClick={() => searchMap(keyword)}
          >
            {label}
          </button>
        ))}
      </div>
      <div className="r-map-frame-wrap">
        {mapLoading && (
          <div className="r-map-frame-loading" role="status">
            <span className="r-loading-ring" aria-hidden="true" />
            <span>正在加载地图</span>
          </div>
        )}
        <iframe
          key={mapUrl}
          ref={searchInputRef}
          className="r-map-frame"
          src={mapUrl}
          title="墨大校园地图与导航"
          allow="geolocation"
          referrerPolicy="strict-origin-when-cross-origin"
          onLoad={() => setMapLoading(false)}
        />
      </div>
      <div className="r-map-footerbar">
        <a
          className="r-map-open-official"
          href={OFFICIAL_MAP_URL}
          target="_blank"
          rel="noreferrer"
        >
          打开官方地图
        </a>
        <div className="r-map-attribution">
          地图与室内导航由墨尔本大学地图和 MazeMap 提供
        </div>
      </div>
    </section>
  );
}

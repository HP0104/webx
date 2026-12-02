import { useState, useMemo } from 'react';
import { useParams, Link, useLocation, useNavigate } from 'react-router-dom';
import { Gamepad2, Star, Download, Calendar, ArrowLeft } from 'lucide-react';
import { useAppContext } from '../App';
import { getGamePath } from '../utils/gameRoutes';
import VideoCardItem from '../components/VideoCardItem';
import Pagination from '../components/Pagination';
import { matchSearch } from '../utils/searchUtils';
import { groupVideosIntoSeries } from '../utils/videoSeriesGrouping';

// Helper to safely extract tags array from either Array or comma-delimited string
const parseTags = (tags) => {
  if (Array.isArray(tags)) return tags.filter(Boolean);
  if (typeof tags === 'string') return tags.split(',').map(t => t.trim()).filter(Boolean);
  return [];
};

// Helper to parse DD/MM/YYYY or YYYY-MM-DD to a Comparable Date Object
const parseDate = (dateStr) => {
  if (!dateStr) return new Date(0);
  if (dateStr.includes('/')) {
    const [day, month, year] = dateStr.split('/');
    return new Date(Number(year), Number(month) - 1, Number(day));
  }
  return new Date(dateStr);
};

function Category() {
  const { categoryType } = useParams();
  const { games, videos = [], loadingGames } = useAppContext();
  const location = useLocation();
  const navigate = useNavigate();
  const searchParams = new URLSearchParams(location.search);
  const searchQuery = searchParams.get('search');

  // Pagination
  const ITEMS_PER_PAGE = 9;
  const [currentPage, setCurrentPage] = useState(1);
  const [prevFilter, setPrevFilter] = useState({ categoryType, searchQuery });
  if (prevFilter.categoryType !== categoryType || prevFilter.searchQuery !== searchQuery) {
    setPrevFilter({ categoryType, searchQuery });
    setCurrentPage(1);
  }

  // Map categoryType to display title and filter/sort logic
  const { title, filteredGames } = useMemo(() => {
    let computedTitle;
    let list = [...games];

    if (searchQuery) {
      computedTitle = `KẾT QUẢ TÌM KIẾM CHO "${searchQuery}"`;
      
      const gameMatches = games.filter(g => 
        matchSearch(g.title, searchQuery) || 
        matchSearch(g.developer, searchQuery) ||
        parseTags(g.tags).some(t => matchSearch(t, searchQuery)) ||
        matchSearch(g.description, searchQuery)
      ).map(g => ({ ...g, itemType: 'game' }));

      const groupedVideos = groupVideosIntoSeries(videos);
      const videoMatches = groupedVideos.filter(v => 
        matchSearch(v.title, searchQuery) || 
        matchSearch(v.description, searchQuery) ||
        parseTags(v.tags).some(t => matchSearch(t, searchQuery)) ||
        (Array.isArray(v.episodes) && v.episodes.some(ep => matchSearch(ep.title, searchQuery)))
      ).map(v => ({ ...v, itemType: 'video' }));

      list = [...gameMatches, ...videoMatches];
    } else {
      switch (categoryType) {
        case 'hot':
          computedTitle = 'GAME HOT';
          list = list.sort((a, b) => (b.views || 0) - (a.views || 0));
          break;
        case '18-plus':
          computedTitle = 'GAME 18+';
          list = list.filter(g => g.is18Plus || g.is18Vn || g.is18Uncensored || g.is18Pc || g.is18Android || parseTags(g.tags).some(t => ['Mature', '18+'].includes(t)));
          break;
        case 'new':
          computedTitle = 'GAME MỚI NHẤT';
          list = list.filter(g => g.isNew);
          list.sort((a, b) => parseDate(b.releaseDate) - parseDate(a.releaseDate));
          break;
        case 'popular':
          computedTitle = 'GAME NHIỀU NGƯỜI CHƠI';
          list = list.filter(g => g.isPopular);
          list.sort((a, b) => (b.downloads || 0) - (a.downloads || 0));
          break;
        case 'top-rated':
          computedTitle = 'GAME ĐÁNH GIÁ CAO';
          list = list.filter(g => g.isTopRated);
          list.sort((a, b) => (b.rating || 0) - (a.rating || 0));
          break;
        case '18-all':
          computedTitle = 'TẤT CẢ GAME 18+';
          list = list.filter(g => g.is18Plus || g.is18Vn || g.is18Uncensored || g.is18Pc || g.is18Android || parseTags(g.tags).some(t => ['Mature', '18+'].includes(t)));
          break;
        case '18-vn':
          computedTitle = 'VIỆT HÓA 18+';
          list = list.filter(g => g.is18Vn);
          break;
        case '18-uncensored':
          computedTitle = '18+ KHÔNG CHE';
          list = list.filter(g => g.is18Uncensored);
          break;
        case '18-pc':
          computedTitle = 'GAME 18+ CHO PC';
          list = list.filter(g => g.is18Pc);
          break;
        case '18-android':
          computedTitle = 'GAME 18+ CHO ANDROID';
          list = list.filter(g => g.is18Android);
          break;
        case 'games':
        default:
          computedTitle = 'TẤT CẢ TRÒ CHƠI';
          break;
      }
    }
    return { title: computedTitle, filteredGames: list };
  }, [games, videos, categoryType, searchQuery]);

  // Pagination calculations
  const totalPages = Math.ceil(filteredGames.length / ITEMS_PER_PAGE);
  const safeCurrentPage = (totalPages > 0 && currentPage > totalPages) ? 1 : currentPage;
  const startIndex = (safeCurrentPage - 1) * ITEMS_PER_PAGE;
  const paginatedGames = filteredGames.slice(startIndex, startIndex + ITEMS_PER_PAGE);

  const handlePageChange = (page) => {
    setCurrentPage(page);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  return (
    <div className="container">
      <div className="section-header" style={{ marginBottom: '2rem' }}>
        <h2 className="section-title" style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
          {searchQuery ? <ArrowLeft size={24} style={{ cursor: 'pointer' }} onClick={() => window.history.back()} /> : <Gamepad2 size={24} color="var(--color-accent)" />}
          {title}
        </h2>
        <div className="section-line"></div>
      </div>

      <style>
        {`
          .mobile-search-box {
            display: none;
          }
          @media (max-width: 768px) {
            .mobile-search-box {
              display: block;
              margin-bottom: 2rem;
            }
          }
        `}
      </style>
      
      {/* Mobile Search Box */}
      <div className="mobile-search-box">
        <form onSubmit={(e) => {
          e.preventDefault();
          const val = e.target.search.value.trim();
          if (val) {
            navigate(`/games?search=${encodeURIComponent(val)}`);
          }
        }} style={{ display: 'flex', gap: '0.5rem' }}>
          <input 
            name="search"
            type="text" 
            placeholder="Tìm game, phim..." 
            defaultValue={searchQuery || ''}
            className="input-field" 
            style={{ flex: 1, padding: '0.6rem 1rem' }}
          />
          <button type="submit" className="btn btn-primary" style={{ padding: '0.6rem 1rem' }}>Tìm</button>
        </form>
      </div>

      {filteredGames.length === 0 ? (
        loadingGames ? (
          <div style={{ minHeight: '40vh', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
            <div className="loading-spinner" />
          </div>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', padding: '6rem 2rem', backgroundColor: 'var(--color-bg-secondary)', borderRadius: '16px', border: '1px solid var(--color-border)', textAlign: 'center' }}>
            <Gamepad2 size={64} style={{ color: 'var(--color-text-muted)', marginBottom: '1.5rem', opacity: 0.3 }} />
            <h3 style={{ color: 'var(--color-text-light)', marginBottom: '0.5rem', fontSize: '1.4rem' }}>Chưa có game nào trong mục này</h3>
            <p style={{ color: 'var(--color-text-muted)', marginBottom: '2rem', maxWidth: '400px' }}>Chúng tôi đang cập nhật thêm nhiều trò chơi mới hấp dẫn thuộc thể loại này. Hãy quay lại sau nhé!</p>
            <Link to="/" className="btn btn-primary">
              Quay về Trang chủ
            </Link>
          </div>
        )
      ) : (
        <>
          <div className="game-grid category-game-grid" style={{ marginBottom: '2rem' }}>
            {paginatedGames.map(game => (
              game.itemType === 'video' ? (
                <VideoCardItem key={`vid-${game.id}`} video={game} />
              ) : (
                <Link 
                  to={getGamePath(game)} 
                  key={game.id} 
                  className="game-card fade-in"
                >
                <div className="game-card-inner">
                  <div className="game-image-wrapper">
                    <img 
                      src={game.image} 
                      alt={game.title} 
                      className="game-image"
                    />
                    <div className="game-badge">
                      <Gamepad2 size={14} />
                      <span>{game.developer || 'PC'}</span>
                    </div>
                    {game.is18Plus && (
                      <div className="game-badge" style={{ left: 'auto', right: '10px', background: 'rgba(255, 77, 79, 0.85)', color: 'white' }}>
                        <span>18+</span>
                      </div>
                    )}
                    <div className="game-overlay">
                      <div className="game-overlay-content">
                        <button className="btn btn-primary" style={{ padding: '0.4rem 1rem', fontSize: '0.8rem' }}>Xem chi tiết</button>
                      </div>
                    </div>
                  </div>

                  <div className="game-info">
                    <h3 className="game-title">{game.title}</h3>
                    
                    <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap', marginBottom: '1rem' }}>
                      {categoryType === 'new' && game.releaseDate && (
                        <span style={{ fontSize: '0.75rem', color: 'var(--color-text-muted)', display: 'flex', alignItems: 'center', gap: '0.2rem' }}>
                          <Calendar size={12} />
                          {game.releaseDate}
                        </span>
                      )}
                      {categoryType === 'popular' && game.downloads !== undefined && game.downloads !== null && (
                        <span style={{ fontSize: '0.75rem', color: 'var(--color-accent)', display: 'flex', alignItems: 'center', gap: '0.2rem', fontWeight: 600 }}>
                          <Download size={12} />
                          {(Number(game.downloads) || 0).toLocaleString('vi-VN')} lượt tải
                        </span>
                      )}
                      {parseTags(game.tags).slice(0, 2).map((tag, idx) => (
                        <span key={idx} style={{ fontSize: '0.7rem', background: 'rgba(255,255,255,0.05)', color: 'var(--color-text-muted)', padding: '0.15rem 0.4rem', borderRadius: '4px', border: '1px solid var(--color-border)' }}>
                          {tag}
                        </span>
                      ))}
                    </div>

                    <div className="game-meta" style={{ justifyContent: 'flex-end' }}>
                      <div className="game-stats">
                        <Star size={14} fill="currentColor" />
                        <span>{game.rating ? game.rating.toFixed(1) : '4.9'}</span>
                      </div>
                    </div>
                  </div>
                  </div>
                </Link>
              )
            ))}
          </div>

          {/* Pagination */}
          <Pagination
            currentPage={safeCurrentPage}
            totalPages={totalPages}
            onPageChange={handlePageChange}
          />
        </>
      )}
    </div>
  );
}

export default Category;
